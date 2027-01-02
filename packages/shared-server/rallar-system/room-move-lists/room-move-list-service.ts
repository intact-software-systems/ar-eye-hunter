import {
    decodeRoomMoveListOutcome,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import type { RoomSharesRecord } from '@shared/api/room-move-lists/room-shares.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import { RuntimeStateWriteConflictError } from '../../runtime-state/optimistic-runtime-state-write.ts';
import { readRuntimeStateObservationsCurrent } from '../../runtime-state/postgres/read-runtime-state-observations-current.ts';
import { writeRuntimeStateConditionalBatch } from '../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { AppInboxMessageContext } from '../app-inbox/app-inbox-contracts.ts';
import { writeAppOutboxInserts } from '../app-outbox/app-outbox-insert.ts';
import { validateComputedProjection } from '../computed-data-validation.ts';
import { writeObservedGroupAuthority } from '../group-state/persistence/aggregate/observed-group-authority.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { encodeJsonWireValue } from '../protocol/json-wire-identity.ts';
import { computeRoomMoveListMutation, type RoomMoveListMutation } from './compute-room-move-list-mutation.ts';
import type { LiveRoomRow } from './read-live-room-rows.ts';
import { readRoomPresence, type RoomPresenceGroups, type RoomPresenceRead } from './read-room-presence.ts';
import {
    decodeRoomMoveListCommand,
    toAdmittedRoomMoveListCommand,
    type RoomMoveListCommand
} from './room-move-list-command.ts';
import type { RoomMoveListRepository } from './room-move-list-repository.ts';
import type { RoomTurnAlertRepository } from './turn-alerts/room-turn-alert-repository.ts';
import type { StoredRoomTurnAlerts } from './turn-alerts/room-turn-alert-storage.ts';

export namespace RoomMoveListService {
    export interface Dependencies {
        readonly appInbox: RallarServerAppInbox;
        readonly groups: RoomPresenceGroups;
        readonly moveLists: RoomMoveListRepository;
        /** Null when the server has no Web Push key: an append then alerts nobody. */
        readonly turnAlerts: Pick<RoomTurnAlertRepository, 'readPlayers'> | null;
        readonly nowEpochMs: () => number;
        /** From 0 up to but not including 1. Nobody may be able to foresee it, because it shuffles what a deal hides and rolls the dice. */
        readonly random: () => number;
    }

    export interface Config {
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
    }
}

export interface RoomMoveListRead {
    readonly command: RoomMoveListCommand;
    readonly traceId: string;
    readonly nowEpochMs: number;
    readonly room: RoomPresenceRead | null;
    readonly list: RuntimeStateEntryValue<RoomMoveListRecord> | null;
    /** The shares of the deal that a pass, a proof or a take names. */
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
    private readonly config: RoomMoveListService.Config;

    constructor(dependencies: RoomMoveListService.Dependencies, config: RoomMoveListService.Config) {
        this.dependencies = dependencies;
        this.config = config;
        this.change = dependencies.appInbox.register<RoomMoveListCommand, RoomMoveListChange.Outcome>({
            type: 'app:rallar-room-move-lists:change',
            decodeEnvelope: ({ data }) => decodeRoomMoveListCommand(data),
            encodeEnvelope: (command) => ({ data: encodeJsonWireValue(command) }),
            toBinding: ({ roomRef, principalId, requestId }) => ({
                contextId: computeSha256CanonicalJson({ roomRef, principalId }),
                resourceId: requestId
            }),
            // The session is left out: a player who signs in again retries the same request.
            toLogicalCommand: ({ roomRef, principalId, requestId, change }) =>
                encodeJsonWireValue({ roomRef, principalId, requestId, change }),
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
        const { outcome, mutation } = computed;
        return await this.dependencies.appInbox.commit(context, outcome, {
            validBeforeEpochMs: mutation?.validBeforeEpochMs ?? null,
            timing: null,
            write: (transaction) => writeRoomMoveListMutation(transaction, mutation)
        });
    }

    private async read(command: RoomMoveListCommand, traceId: string): Promise<RoomMoveListRead> {
        const { groups, moveLists, nowEpochMs } = this.dependencies;
        const { roomRef, change } = command;
        const room = await readRoomPresence(groups, roomRef, nowEpochMs());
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
            return (change.proof ?? change.take)?.deal ?? null;
        default:
            return null;
    }
}

async function writeRoomMoveListMutation(transaction: PSqlSql, mutation: RoomMoveListMutation | null): Promise<void> {
    if (mutation === null) {
        return;
    }
    if (mutation.openingAuthority !== null) {
        await writeObservedGroupAuthority(transaction, mutation.openingAuthority);
    }
    await writeRuntimeStateConditionalBatch(transaction, mutation.storage);
    if (!await readRuntimeStateObservationsCurrent(transaction, mutation.authority)) {
        throw new RuntimeStateWriteConflictError();
    }
    await writeAppOutboxInserts(transaction, mutation.outbox);
}
