import {
    decodeRoomMoveListChange,
    decodeRoomMoveListOutcome,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import type { RoomSharesRecord } from '@shared/api/room-move-lists/room-shares.ts';

import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { AppInboxMessageContext } from '../app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection } from '../computed-data-validation.ts';
import { encodeJsonWireValue } from '../protocol/json-wire-identity.ts';
import type { LiveRoomRow } from '../room-players/read-live-room-rows.ts';
import {
    readRoomWithSessions,
    type RoomWithSessions,
    type RoomWithSessionsReader
} from '../room-players/read-room-with-sessions.ts';
import { toRoomPlayerBinding, toRoomPlayerLogicalCommand } from '../room-players/room-player-command.ts';
import { commitRoomPlayerChange, type RoomPlayerMutationConfig } from '../room-players/room-player-mutation.ts';
import { computeRoomMoveListMutation } from './compute-room-move-list-mutation.ts';
import {
    decodeRoomMoveListCommand,
    toAdmittedRoomMoveListCommand,
    type RoomMoveListCommand
} from './room-move-list-command.ts';
import type { RoomMoveListRepository } from './room-move-list-repository.ts';
import type { RoomTurnAlertRepository } from './turn-alerts/room-turn-alert-repository.ts';
import type { StoredRoomTurnAlerts } from './turn-alerts/room-turn-alert-storage.ts';

export namespace RoomMoveListService {
    export interface Dependencies extends RoomWithSessionsReader {
        readonly appInbox: RallarServerAppInbox;
        readonly moveLists: RoomMoveListRepository;
        /** Null when the server has no Web Push key: an append then alerts nobody. */
        readonly turnAlerts: Pick<RoomTurnAlertRepository, 'readPlayers'> | null;
        /** From 0 up to but not including 1. Nobody may be able to foresee it, because it shuffles what a deal hides. */
        readonly random: () => number;
    }
}

export interface RoomMoveListRead {
    readonly command: RoomMoveListCommand;
    readonly traceId: string;
    readonly nowEpochMs: number;
    /** Null when the room is gone or has ended. */
    readonly room: RoomWithSessions | null;
    readonly list: RuntimeStateEntryValue<RoomMoveListRecord> | null;
    /** The shares of the deal that a pass or a proof names. */
    readonly shares: RuntimeStateEntryValue<RoomSharesRecord> | null;
    /** The consents of the seats that this move alerts. */
    readonly alertConsents: readonly StoredRoomTurnAlerts[];
    /** The moves and shares of the list that this command would replace. */
    readonly replacedRows: readonly LiveRoomRow[];
}

/** The room's shared move list and its players' result. The service orders, bounds and stores; it judges no move. */
export class RoomMoveListService {
    readonly change: RallarServerAppInbox.Operation<RoomMoveListCommand, RoomMoveListChange.Outcome>;
    private readonly dependencies: RoomMoveListService.Dependencies;
    private readonly config: RoomPlayerMutationConfig;

    constructor(dependencies: RoomMoveListService.Dependencies, config: RoomPlayerMutationConfig) {
        this.dependencies = dependencies;
        this.config = config;
        this.change = dependencies.appInbox.register<RoomMoveListCommand, RoomMoveListChange.Outcome>({
            type: 'app:rallar-room-move-lists:change',
            decodeEnvelope: ({ data }) => decodeRoomMoveListCommand(data),
            encodeEnvelope: (command) => ({ data: encodeJsonWireValue(command) }),
            toBinding: toRoomPlayerBinding,
            toLogicalCommand: toRoomPlayerLogicalCommand,
            materialize: (command) => toAdmittedRoomMoveListCommand(command, dependencies.random),
            encodeResult: (outcome) => encodeJsonWireValue(outcome),
            decodeResult: (outcome) => decodeRoomMoveListOutcome(outcome),
            writeQueuedCommand: (command, context) => this.writeQueuedCommand(command, context)
        });
    }

    private async writeQueuedCommand(
        command: RoomMoveListCommand,
        context: AppInboxMessageContext<RoomMoveListChange.Outcome>
    ): Promise<RoomMoveListChange.Outcome> {
        const read = await this.read(command, context.message.id.traceId);
        const computed = computeRoomMoveListMutation(read, this.config);
        const [issue] = validateComputedProjection(
            computeRoomMoveListMutation(read, this.config),
            computed,
            'room move list'
        );
        if (issue) {
            throw issue.cause;
        }
        return await commitRoomPlayerChange(this.dependencies.appInbox, context, computed);
    }

    private async read(command: RoomMoveListCommand, traceId: string): Promise<RoomMoveListRead> {
        const { moveLists, nowEpochMs } = this.dependencies;
        const { roomRef, change } = command;
        const room = await readRoomWithSessions(this.dependencies, roomRef);
        const deal = resolveNamedDeal(change);
        const { list, shares } = deal === null
            ? { list: await moveLists.findList(roomRef), shares: null }
            : await moveLists.findListWithShares(roomRef, deal);
        const replaces = change.action === 'open' && list !== null && list.value.listId !== change.listId;
        return {
            command,
            traceId,
            nowEpochMs: nowEpochMs(),
            room,
            list,
            shares,
            alertConsents: list === null ? [] : await this.readAlertConsents(command, list.value),
            replacedRows: replaces ? await moveLists.readReplacedRows(roomRef) : []
        };
    }

    private async readAlertConsents(
        { roomRef, change }: RoomMoveListCommand,
        list: RoomMoveListRecord
    ): Promise<readonly StoredRoomTurnAlerts[]> {
        const { turnAlerts } = this.dependencies;
        if (turnAlerts === null || change.action !== 'append' || change.alertSeats === undefined) {
            return [];
        }
        const alertSeats = change.alertSeats;
        const players = list.seats.filter(({ seat }) => alertSeats.includes(seat));
        const stored = await turnAlerts.readPlayers(roomRef, players.map(({ principalId }) => principalId));
        return stored.map(({ value }) => value);
    }
}

/** The number of the deal whose shares decide about the change. */
function resolveNamedDeal(change: RoomMoveListChange): number | null {
    switch (change.action) {
        case 'pass':
            return change.deal;
        case 'append':
            return change.proof?.deal ?? null;
        default:
            return null;
    }
}
