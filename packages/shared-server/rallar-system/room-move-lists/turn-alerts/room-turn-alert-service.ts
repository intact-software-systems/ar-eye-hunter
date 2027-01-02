import {
    decodeRoomTurnAlertOutcome,
    type RoomTurnAlertChange
} from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-change.ts';

import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import type { RallarServerAppInbox } from '../../../rallar-server/rallar-server-app-inbox.ts';
import { writeRuntimeStateConditionalBatch } from '../../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { AppInboxMessageContext } from '../../app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection } from '../../computed-data-validation.ts';
import { writeObservedGroupAuthority } from '../../group-state/persistence/aggregate/observed-group-authority.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { encodeJsonWireValue } from '../../protocol/json-wire-identity.ts';
import { readRoomPresence, type RoomPresenceGroups } from '../read-room-presence.ts';
import {
    computeRoomTurnAlertMutation,
    type RoomTurnAlertMutation,
    type RoomTurnAlertRead
} from './compute-room-turn-alert-mutation.ts';
import { decodeRoomTurnAlertCommand, type RoomTurnAlertCommand } from './room-turn-alert-command.ts';
import type { RoomTurnAlertRepository } from './room-turn-alert-repository.ts';

export namespace RoomTurnAlertService {
    export interface Dependencies {
        readonly appInbox: RallarServerAppInbox;
        readonly groups: RoomPresenceGroups;
        readonly turnAlerts: RoomTurnAlertRepository;
        readonly nowEpochMs: () => number;
    }
}

/** Which devices of a room's players are told about their turn. Each player decides for its own devices. */
export class RoomTurnAlertService {
    readonly change: RallarServerAppInbox.Operation<RoomTurnAlertCommand, RoomTurnAlertChange.Outcome>;
    private readonly dependencies: RoomTurnAlertService.Dependencies;

    constructor(dependencies: RoomTurnAlertService.Dependencies) {
        this.dependencies = dependencies;
        this.change = dependencies.appInbox.register<RoomTurnAlertCommand, RoomTurnAlertChange.Outcome>({
            type: 'app:rallar-turn-alerts:change',
            decodeEnvelope: ({ data }) => decodeRoomTurnAlertCommand(data),
            encodeEnvelope: (command) => ({ data: encodeJsonWireValue(command) }),
            toBinding: ({ roomRef, principalId, requestId }) => ({
                contextId: computeSha256CanonicalJson({ roomRef, principalId }),
                resourceId: requestId
            }),
            // The session is left out: a player who signs in again retries the same request.
            toLogicalCommand: ({ roomRef, principalId, requestId, change }) =>
                encodeJsonWireValue({ roomRef, principalId, requestId, change }),
            materialize: (command) => command,
            encodeResult: (outcome) => encodeJsonWireValue(outcome),
            decodeResult: (outcome) => decodeRoomTurnAlertOutcome(outcome),
            writeQueuedCommand: (command, context) => this.writeQueuedCommand(command, context)
        });
    }

    private async writeQueuedCommand(
        command: RoomTurnAlertCommand,
        context: AppInboxMessageContext<RoomTurnAlertChange.Outcome>
    ): Promise<RoomTurnAlertChange.Outcome> {
        const read = await this.read(command);
        const computed = computeRoomTurnAlertMutation(read);
        const [issue] = validateComputedProjection(computeRoomTurnAlertMutation(read), computed, 'room turn alerts');
        if (issue) {
            throw issue.cause;
        }
        const { outcome, mutation } = computed;
        return await this.dependencies.appInbox.commit(context, outcome, {
            validBeforeEpochMs: mutation?.validBeforeEpochMs ?? null,
            timing: null,
            write: (transaction) => writeRoomTurnAlertMutation(transaction, mutation)
        });
    }

    private async read(command: RoomTurnAlertCommand): Promise<RoomTurnAlertRead> {
        const { groups, turnAlerts, nowEpochMs } = this.dependencies;
        const { roomRef, principalId, change } = command;
        if (change.action === 'disable') {
            const stored = await turnAlerts.readPlayers(roomRef, [principalId]);
            return { command, nowEpochMs: nowEpochMs(), room: null, stored };
        }
        const room = await readRoomPresence(groups, roomRef, nowEpochMs());
        const stored = await turnAlerts.readRoom(roomRef);
        return { command, nowEpochMs: nowEpochMs(), room, stored };
    }
}

async function writeRoomTurnAlertMutation(transaction: PSqlSql, mutation: RoomTurnAlertMutation | null): Promise<void> {
    if (mutation === null) {
        return;
    }
    if (mutation.enablingAuthority !== null) {
        await writeObservedGroupAuthority(transaction, mutation.enablingAuthority);
    }
    await writeRuntimeStateConditionalBatch(transaction, { creation: null, batch: mutation.storage, inserts: [] });
}
