import {
    decodeRoomTurnAlertOutcome,
    type RoomTurnAlertChange
} from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-change.ts';

import type { RallarServerAppInbox } from '../../../rallar-server/rallar-server-app-inbox.ts';
import type { AppInboxMessageContext } from '../../app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection } from '../../computed-data-validation.ts';
import { encodeJsonWireValue } from '../../protocol/json-wire-identity.ts';
import { readRoomWithSessions, type RoomWithSessionsReader } from '../../room-players/read-room-with-sessions.ts';
import {
    toRoomPlayerBinding,
    toRoomPlayerLogicalCommand,
    type RoomPlayerCommand
} from '../../room-players/room-player-command.ts';
import { commitRoomPlayerChange } from '../../room-players/room-player-mutation.ts';
import { computeRoomTurnAlertMutation, type RoomTurnAlertRead } from './compute-room-turn-alert-mutation.ts';
import { decodeRoomTurnAlertCommand } from './room-turn-alert-command.ts';
import type { RoomTurnAlertRepository } from './room-turn-alert-repository.ts';

export namespace RoomTurnAlertService {
    export interface Dependencies extends RoomWithSessionsReader {
        readonly appInbox: RallarServerAppInbox;
        readonly turnAlerts: RoomTurnAlertRepository;
    }
}

/** Which devices of a room's players are told about their turn. Each player decides for its own devices. */
export class RoomTurnAlertService {
    readonly change: RallarServerAppInbox.Operation<
        RoomPlayerCommand<RoomTurnAlertChange>,
        RoomTurnAlertChange.Outcome
    >;
    private readonly dependencies: RoomTurnAlertService.Dependencies;

    constructor(dependencies: RoomTurnAlertService.Dependencies) {
        this.dependencies = dependencies;
        this.change = dependencies.appInbox.register<
            RoomPlayerCommand<RoomTurnAlertChange>,
            RoomTurnAlertChange.Outcome
        >({
            type: 'app:rallar-turn-alerts:change',
            decodeEnvelope: ({ data }) => decodeRoomTurnAlertCommand(data),
            encodeEnvelope: (command) => ({ data: encodeJsonWireValue(command) }),
            toBinding: toRoomPlayerBinding,
            toLogicalCommand: toRoomPlayerLogicalCommand,
            materialize: (command) => command,
            encodeResult: (outcome) => encodeJsonWireValue(outcome),
            decodeResult: (outcome) => decodeRoomTurnAlertOutcome(outcome),
            writeQueuedCommand: (command, context) => this.writeQueuedCommand(command, context)
        });
    }

    private async writeQueuedCommand(
        command: RoomPlayerCommand<RoomTurnAlertChange>,
        context: AppInboxMessageContext<RoomTurnAlertChange.Outcome>
    ): Promise<RoomTurnAlertChange.Outcome> {
        const read = await this.read(command);
        const computed = computeRoomTurnAlertMutation(read);
        const [issue] = validateComputedProjection(computeRoomTurnAlertMutation(read), computed, 'room turn alerts');
        if (issue) {
            throw issue.cause;
        }
        return await commitRoomPlayerChange(this.dependencies.appInbox, context, computed);
    }

    private async read(command: RoomPlayerCommand<RoomTurnAlertChange>): Promise<RoomTurnAlertRead> {
        const { turnAlerts, nowEpochMs } = this.dependencies;
        const { roomRef, principalId, change } = command;
        if (change.action === 'disable') {
            const stored = await turnAlerts.readPlayers(roomRef, [principalId]);
            return { command, nowEpochMs: nowEpochMs(), room: null, stored };
        }
        const room = await readRoomWithSessions(this.dependencies, roomRef);
        const stored = await turnAlerts.readRoom(roomRef);
        return { command, nowEpochMs: nowEpochMs(), room, stored };
    }
}
