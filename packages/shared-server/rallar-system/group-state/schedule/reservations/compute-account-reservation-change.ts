import { allocateLobbyPlaces } from '@shared/api/room-lobbies/room-lobby-allocation.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { toPolicySnapshot } from '../../mutation/aggregate/group-aggregate-mutation-policy.ts';
import type { GroupMutationComputed } from '../../mutation/group-mutation-contracts.ts';
import { noOp, rejected, rejectedByGroupPolicy } from '../../mutation/group-mutation-result.ts';
import { canUseGroupAdmissionCredentials } from '../../policy/can-use-group-admission-credentials.ts';
import {
    computeSessionInterestEffect,
    computeSessionWrite,
    type GroupSessionMutation
} from '../group-session-write.ts';
import { withPendingTransfers } from './group-session-reservation-storage.ts';
import { computeGroupSessionReservation } from './group-session-reservations.ts';
import { transferableSessionPrincipals } from './group-session-waitlist.ts';
import { occupiedSessionPlayers } from './settle-scheduled-seats.ts';

export function computeAccountReservationChange(mutation: GroupSessionMutation): GroupMutationComputed {
    const { command, read, facts, stored, schedule, reservations, principalId } = mutation;
    const action = command.input.action;
    if (
        action !== 'reserve' && action !== 'withdraw' && action !== 'wait' && action !== 'reconfirm' &&
        action !== 'accept-offer' && action !== 'confirm-standby' && action !== 'accept-standby'
    ) {
        throw new TypeError('Unsupported session reservation decision');
    }
    const lobby = read.lobbyState?.lobby?.value;
    // Deadline delivery can lag the reservation request. Resolve current seats and queued offers at the same instant.
    const places = lobby ? allocateLobbyPlaces(lobby, facts.attemptAtEpochMs, lobby.revision + 1) : lobby;
    const activePlayerPrincipalIds = occupiedSessionPlayers(read, facts.attemptAtEpochMs);
    if (action !== 'withdraw') {
        const registered = reservations.value.principalIds.includes(principalId) ||
            activePlayerPrincipalIds.includes(principalId);
        if (places?.registration.closed && !registered && action !== 'confirm-standby' && action !== 'accept-standby') {
            return rejectedByGroupPolicy({
                command,
                read,
                facts,
                denial: { allowed: false, code: 'group-admission-closed', message: 'Lobby registration has closed.' }
            });
        }
        const credentials = canUseGroupAdmissionCredentials({
            snapshot: toPolicySnapshot(read, command.aggregateRef, facts.attemptAtEpochMs),
            actor: { principalId, sessionId: command.input.actorSessionId ?? undefined },
            guestBooking: facts.internalAuthority === 'guest-booking',
            nowEpochMs: facts.attemptAtEpochMs
        });
        if (!credentials.allowed) {
            return rejectedByGroupPolicy({ command, read, facts, denial: credentials });
        }
    }
    if (stored.value.maxMembers === null) {
        throw new TypeError('Scheduled rooms require explicit capacity');
    }
    const result = computeGroupSessionReservation({
        schedule,
        reservations: reservations.value,
        activePlayerPrincipalIds,
        nowEpochMs: facts.attemptAtEpochMs,
        action,
        lobbyPolicy: lobby?.policy,
        principalId,
        allocationRevision: stored.value.snapshotVersion + 1,
        cutoffEpochMs: places?.registration.atEpochMs ?? undefined,
        eligibleUntilEpochMs: facts.internalAuthority !== 'guest-booking' && stored.value.joinMode === 'invite-only' &&
                read.actorMember?.status === 'invited'
            ? read.actorMember.invitationExpiresAtEpochMs ?? undefined
            : undefined,
        offerWindows: facts.sessionOfferWindows,
        offerRevision: 'offerRevision' in command.input ? command.input.offerRevision : undefined,
        expectedScheduleRevision: command.input.expectedScheduleRevision,
        maxPlayers: stored.value.maxMembers
    });
    if (result.outcome === 'denied') {
        return rejected({
            command,
            read,
            facts,
            rejectionCode: 'group-mutation-rejected',
            message: `Reservation refused: ${result.reason}.`
        });
    }
    const transferable = new Set(transferableSessionPrincipals(result.reservations, facts.attemptAtEpochMs));
    // Accepting changes what the code could move. A racing redemption must review a fresh transfer.
    if (action === 'accept-offer' || action === 'accept-standby') {
        transferable.delete(principalId);
    }
    const pendingTransfers = (reservations.value.pendingTransfers ?? []).filter((offer) =>
        transferable.has(offer.principalId)
    );
    const nextReservations = withPendingTransfers(
        { ...command.aggregateRef, ...result.reservations },
        pendingTransfers
    );
    const intentEffect = computeSessionInterestEffect(mutation);
    return intentEffect === null && jsonEquals(nextReservations, reservations.value)
        ? noOp(command, read, facts)
        : computeSessionWrite(mutation, {
            schedule,
            reservations: nextReservations,
            intentEffects: intentEffect ? [intentEffect] : [],
            editsSchedule: false
        });
}
