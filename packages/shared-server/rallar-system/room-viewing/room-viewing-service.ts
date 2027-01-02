import type { RoomPlayerSession } from '@shared/api/group-presence/present-room-players.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    decodeRoomViewingOutcome,
    type RoomViewingChange
} from '@shared/api/room-viewing/room-viewing-change.ts';
import {
    computeMemberRoomViewing,
    type RoomViewing,
    type RoomViewingRecord
} from '@shared/api/room-viewing/room-viewing.ts';

import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { AppInboxMessageContext } from '../app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection } from '../computed-data-validation.ts';
import { encodeJsonWireValue } from '../protocol/json-wire-identity.ts';
import {
    readRoomWithSessions,
    type RoomWithSessions,
    type RoomWithSessionsReader
} from '../room-players/read-room-with-sessions.ts';
import { toRoomPlayerBinding, toRoomPlayerLogicalCommand } from '../room-players/room-player-command.ts';
import { commitRoomPlayerChange, type RoomPlayerMutationConfig } from '../room-players/room-player-mutation.ts';
import { computeRoomViewingMutation, resolveActiveMember } from './compute-room-viewing-mutation.ts';
import { decodeRoomViewingCommand, type RoomViewingCommand } from './room-viewing-command.ts';
import type { RoomViewingRepository } from './room-viewing-repository.ts';
import { toRoomViewingChoiceToken } from './to-room-viewing-choice-token.ts';

export namespace RoomViewingService {
    export interface Dependencies extends RoomWithSessionsReader {
        readonly appInbox: RallarServerAppInbox;
        readonly viewings: RoomViewingRepository;
        /** Answers an id that nobody can guess. */
        readonly createViewingId: () => string;
    }
}

export interface RoomViewingRead {
    readonly command: RoomViewingCommand;
    readonly traceId: string;
    readonly nowEpochMs: number;
    /** Null when the room is gone or has ended. */
    readonly room: RoomWithSessions | null;
    readonly viewing: RuntimeStateEntryValue<RoomViewingRecord> | null;
    /** The row that finds the room by the stored viewing's id; null while no viewing is stored. */
    readonly viewedRoom: RuntimeStateEntryValue<GroupRef> | null;
}

/** The players' agreement that people outside their room may view it. */
export class RoomViewingService {
    readonly change: RallarServerAppInbox.Operation<RoomViewingCommand, RoomViewingChange.Outcome>;
    private readonly dependencies: RoomViewingService.Dependencies;
    private readonly config: RoomPlayerMutationConfig;

    constructor(dependencies: RoomViewingService.Dependencies, config: RoomPlayerMutationConfig) {
        this.dependencies = dependencies;
        this.config = config;
        this.change = dependencies.appInbox.register<RoomViewingCommand, RoomViewingChange.Outcome>({
            type: 'app:rallar-room-viewing:change',
            decodeEnvelope: ({ data }) => decodeRoomViewingCommand(data),
            encodeEnvelope: (command) => ({ data: encodeJsonWireValue(command) }),
            toBinding: toRoomPlayerBinding,
            toLogicalCommand: toRoomPlayerLogicalCommand,
            materialize: (command) => ({ ...command, newViewingId: dependencies.createViewingId() }),
            encodeResult: (outcome) => encodeJsonWireValue(outcome),
            decodeResult: (outcome) => decodeRoomViewingOutcome(outcome),
            writeQueuedCommand: (command, context) => this.writeQueuedCommand(command, context)
        });
    }

    /** What the member may know of the viewing now; null for somebody who is not a member of the room. */
    async readMemberViewing(member: RoomPlayerSession): Promise<RoomViewing.Member | null> {
        const room = await readRoomWithSessions(this.dependencies, member.roomRef);
        const snapshot = room?.group.snapshot;
        const reader = resolveActiveMember(snapshot, member.principalId);
        if (!snapshot || !reader) {
            return null;
        }
        const record = (await this.dependencies.viewings.find(member.roomRef))?.value ?? null;
        return computeMemberRoomViewing(
            { snapshot, viewing: record?.viewing ?? null, nowEpochMs: this.dependencies.nowEpochMs() },
            member,
            toRoomViewingChoiceToken(reader, record)
        );
    }

    private async writeQueuedCommand(
        command: RoomViewingCommand,
        context: AppInboxMessageContext<RoomViewingChange.Outcome>
    ): Promise<RoomViewingChange.Outcome> {
        const read = await this.read(command, context.message.id.traceId);
        const computed = computeRoomViewingMutation(read, this.config);
        const [issue] = validateComputedProjection(
            computeRoomViewingMutation(read, this.config),
            computed,
            'room viewing'
        );
        if (issue) {
            throw issue.cause;
        }
        return await commitRoomPlayerChange(this.dependencies.appInbox, context, computed);
    }

    private async read(command: RoomViewingCommand, traceId: string): Promise<RoomViewingRead> {
        const { viewings, nowEpochMs } = this.dependencies;
        const room = await readRoomWithSessions(this.dependencies, command.roomRef);
        const viewing = await viewings.find(command.roomRef);
        const viewingId = viewing?.value.viewing?.viewingId;
        const viewedRoom = viewingId === undefined ? null : await viewings.findViewedRoom(viewingId);
        return { command, traceId, nowEpochMs: nowEpochMs(), room, viewing, viewedRoom };
    }
}
