import type { RemoteClockDeadlineComparison } from '../../resilience/remote-clock.ts';
import type { RallarGroupDirectorAppointment } from '../group-director.ts';
import type { GroupRole } from '../group-types.ts';
import { computeRoomDirectorLoss } from './room-director-succession-presence.ts';
import type { RoomDirectorSuccession } from './room-director-succession-record.ts';

export interface RoomDirectorSuccessionSeat {
    readonly principalId: string;
    readonly sessionId: string;
    readonly role: GroupRole;
}

export interface ResolveRoomDirectorSuccessionCommandInput {
    readonly appointment: RallarGroupDirectorAppointment | null;
    readonly succession: RoomDirectorSuccession | null;
    readonly seat: RoomDirectorSuccessionSeat;
    /**
     * The app's policy, configured before a room's first appointment; null appoints under the server's default
     * windows.
     */
    readonly initialPolicy: RoomDirectorSuccession.Policy | null;
    /** Only `at-or-after` and `before` decide; a deadline the server-time window cannot place decides nothing. */
    readonly compareDeadline: (deadlineEpochMs: number) => RemoteClockDeadlineComparison;
}

/**
 * The one succession command this seat may send now, chosen by the rule `changeRoomDirectorSuccession` judges by:
 * an owner or admin opens an empty room; after a lost director's reconnect window the designated deputy claims
 * until its own window ends, then any non-spectator, the returning director included, claims the seat. The server
 * rechecks the epoch, presence and windows at commit, so several seats may send the same claim.
 */
export function resolveRoomDirectorSuccessionCommand(
    input: ResolveRoomDirectorSuccessionCommandInput
): RoomDirectorSuccession.Command | undefined {
    const { appointment, succession, seat } = input;
    if (!appointment) {
        return resolveOpeningCommand(input);
    }
    if (!succession) {
        return undefined;
    }
    const loss = resolveLoss(appointment, succession, input.compareDeadline);
    if (!loss || input.compareDeadline(loss.reconnectUntilEpochMs) !== 'at-or-after') {
        return undefined;
    }
    const expectedDirectorEpoch = appointment.epoch;
    const deputyReserved = succession.deputyPrincipalId !== null && !loss.declined &&
        input.compareDeadline(loss.deputyUntilEpochMs) !== 'at-or-after';
    if (deputyReserved) {
        const deputyMayClaim = seat.principalId === succession.deputyPrincipalId &&
            input.compareDeadline(loss.deputyUntilEpochMs) === 'before';
        return deputyMayClaim ? { operation: 'claim-deputy', expectedDirectorEpoch } : undefined;
    }
    return seat.role === 'spectator' ? undefined : { operation: 'claim-player', expectedDirectorEpoch };
}

function resolveOpeningCommand(
    input: ResolveRoomDirectorSuccessionCommandInput
): RoomDirectorSuccession.Command | undefined {
    const { seat, initialPolicy } = input;
    if (seat.role !== 'owner' && seat.role !== 'admin') {
        return undefined;
    }
    if (initialPolicy && !input.succession) {
        return { operation: 'configure', expectedDirectorEpoch: 0, expectedRevision: 0, ...initialPolicy };
    }
    return {
        operation: 'appoint',
        expectedDirectorEpoch: 0,
        targetPrincipalId: seat.principalId,
        targetSessionId: seat.sessionId
    };
}

/** The recorded loss, or the one the server records once the director's lease has ended. */
function resolveLoss(
    appointment: RallarGroupDirectorAppointment,
    succession: RoomDirectorSuccession,
    compareDeadline: ResolveRoomDirectorSuccessionCommandInput['compareDeadline']
): RoomDirectorSuccession.Loss | null {
    const leaseEnd = succession.directorLeaseExpiresAtEpochMs;
    if (succession.loss || leaseEnd === null || compareDeadline(leaseEnd) !== 'at-or-after') {
        return succession.loss;
    }
    return computeRoomDirectorLoss(appointment, succession, leaseEnd);
}
