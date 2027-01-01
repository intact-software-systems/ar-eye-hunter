import {
    decodeRoomMoveListChange,
    decodeRoomMoveListOutcome,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';

import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry } from '../../runtime-state/runtime-state-repository.ts';
import type { AppInboxMessageContext } from '../app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection } from '../computed-data-validation.ts';
import { encodeJsonWireValue } from '../protocol/json-wire-identity.ts';
import {
    readRoomWithSessions,
    type RoomWithSessions,
    type RoomWithSessionsReader
} from '../room-players/read-room-with-sessions.ts';
import {
    decodeRoomPlayerCommand,
    toRoomPlayerBinding,
    toRoomPlayerLogicalCommand,
    type RoomPlayerCommand
} from '../room-players/room-player-command.ts';
import { commitRoomPlayerChange, type RoomPlayerMutationConfig } from '../room-players/room-player-mutation.ts';
import { computeRoomMoveListMutation } from './compute-room-move-list-mutation.ts';
import type { RoomMoveListRepository } from './room-move-list-repository.ts';

export namespace RoomMoveListService {
    export interface Dependencies extends RoomWithSessionsReader {
        readonly appInbox: RallarServerAppInbox;
        readonly moveLists: RoomMoveListRepository;
    }
}

export interface RoomMoveListRead {
    readonly command: RoomPlayerCommand<RoomMoveListChange>;
    readonly traceId: string;
    readonly nowEpochMs: number;
    /** Null when the room is gone or has ended. */
    readonly room: RoomWithSessions | null;
    readonly list: RuntimeStateEntryValue<RoomMoveListRecord> | null;
    /** The moves of the list that this command would replace. */
    readonly replacedMoves: readonly RuntimeStateEntry[];
}

/** The room's shared move list and its players' result. The service orders, bounds and stores; it judges no move. */
export class RoomMoveListService {
    readonly change: RallarServerAppInbox.Operation<RoomPlayerCommand<RoomMoveListChange>, RoomMoveListChange.Outcome>;
    private readonly dependencies: RoomMoveListService.Dependencies;
    private readonly config: RoomPlayerMutationConfig;

    constructor(dependencies: RoomMoveListService.Dependencies, config: RoomPlayerMutationConfig) {
        this.dependencies = dependencies;
        this.config = config;
        this.change = dependencies.appInbox.register<RoomPlayerCommand<RoomMoveListChange>, RoomMoveListChange.Outcome>(
            {
                type: 'app:rallar-room-move-lists:change',
                decodeEnvelope: ({ data }) =>
                    decodeRoomPlayerCommand(data, decodeRoomMoveListChange, 'Room move list command'),
                encodeEnvelope: (command) => ({ data: encodeJsonWireValue(command) }),
                toBinding: toRoomPlayerBinding,
                toLogicalCommand: toRoomPlayerLogicalCommand,
                materialize: (command) => command,
                encodeResult: (outcome) => encodeJsonWireValue(outcome),
                decodeResult: (outcome) => decodeRoomMoveListOutcome(outcome),
                writeQueuedCommand: (command, context) => this.writeQueuedCommand(command, context)
            }
        );
    }

    private async writeQueuedCommand(
        command: RoomPlayerCommand<RoomMoveListChange>,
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

    private async read(command: RoomPlayerCommand<RoomMoveListChange>, traceId: string): Promise<RoomMoveListRead> {
        const { moveLists, nowEpochMs } = this.dependencies;
        const { roomRef, change } = command;
        const room = await readRoomWithSessions(this.dependencies, roomRef);
        const list = await moveLists.findList(roomRef);
        const replaces = change.action === 'open' && list !== null && list.value.listId !== change.listId;
        return {
            command,
            traceId,
            nowEpochMs: nowEpochMs(),
            room,
            list,
            replacedMoves: replaces ? await moveLists.readMoveEntries(roomRef) : []
        };
    }
}
