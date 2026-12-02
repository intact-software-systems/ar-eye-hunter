import { allocateScheduledSeats } from './group-session-reservations.ts';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GuestTransferCommand } from '@shared/api/room-guests/guest-transfer-command.ts';
import { allocateLobbyPlaces } from '@shared/api/room-lobbies/room-lobby-allocation.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { toPolicySnapshot } from '../../mutation/aggregate/group-aggregate-mutation-policy.ts';
import type { GroupMutationComputed } from '../../mutation/group-mutation-contracts.ts';
import { noOp, rejected, rejectedByGroupPolicy } from '../../mutation/group-mutation-result.ts';
import { canUseGroupAdmissionCredentials } from '../../policy/can-use-group-admission-credentials.ts';
import { GROUP_SESSION_INTENTS_NAMESPACE, groupSessionIntentKey } from '../group-session-intent-storage.ts';
import {
    computeSessionInterestEffect,
    computeSessionWrite,
    type GroupSessionMutation
} from '../group-session-write.ts';
import { withPendingTransfers } from './group-session-reservation-storage.ts';
import {
    replaceSessionWaitlist,
    transferableSessionPrincipals
} from './group-session-waitlist.ts';
import { occupiedSessionPlayers } from './settle-scheduled-seats.ts';

export function computeReservationTransfer(
    mutation: GroupSessionMutation,
    transfer: GuestTransferCommand
): GroupMutationComputed {
    const { command, read, facts, schedule, principalId, reservations } = mutation;
    const stored = reservations.value;
    const now = facts.attemptAtEpochMs;
    const timing = toGroupSessionTiming(schedule, now);
    const refuse = (message: string) =>
        rejected({ command, read, facts, rejectionCode: 'group-mutation-rejected', message });
    if (
        facts.internalAuthority !== 'guest-booking' || timing.phase === 'cancelled' ||
        (timing.phase === 'reservations-expired' && !schedule.liveStandby)
    ) {
        return refuse('Guest transfer unavailable.');
    }
    const lobby = read.lobbyState?.lobby?.value;
    const settled = lobby && allocateLobbyPlaces(lobby, now, lobby.revision + 1);
    if (mutation.stored.value.maxMembers === null) {
        throw new TypeError('Scheduled rooms require explicit capacity');
    }
    const places = allocateScheduledSeats({
        reservations: stored,
        schedule,
        lobbyPolicy: lobby?.policy,
        nowEpochMs: now,
        activePlayerPrincipalIds: occupiedSessionPlayers(read, now),
        allocationRevision: mutation.stored.value.snapshotVersion + 1,
        maxPlayers: mutation.stored.value.maxMembers,
        cutoffEpochMs: settled?.registration.atEpochMs ?? undefined
    });
    const transferable = new Set(transferableSessionPrincipals(places, now));
    const current = (stored.pendingTransfers ?? []).filter((offer) =>
        offer.expiresAtEpochMs > now && transferable.has(offer.principalId)
    );
    if (transfer.action !== 'redeem-transfer') {
        if (!transferable.has(principalId) || !read.sessionIntent) {
            return refuse('A current scheduled place is required.');
        }
        const pendingTransfers = current.filter((offer) => offer.principalId !== principalId);
        if (transfer.action === 'cancel-transfer' && pendingTransfers.length === current.length) {
            return noOp(command, read, facts);
        }
        if (transfer.action === 'issue-transfer') {
            if (current.some((offer) => offer.digest === transfer.transferDigest)) {
                return refuse('Issue a fresh transfer code.');
            }
            pendingTransfers.push({
                principalId,
                digest: transfer.transferDigest,
                expiresAtEpochMs: now + transfer.windowMs,
                intentRevision: read.sessionIntent.entry.revision
            });
        }
        return computeSessionWrite(mutation, {
            schedule,
            reservations: withPendingTransfers({ ...command.aggregateRef, ...places }, pendingTransfers),
            intentEffects: [],
            editsSchedule: false
        });
    }

    const offer = current.find((candidate) => candidate.digest === transfer.transferDigest);
    if (!offer) {
        return refuse('Guest transfer unavailable.');
    }
    const occupied = places.principalIds.includes(principalId) ||
        places.waitlist?.some((row) => row.principalId === principalId && row.state !== 'expired') ||
        mutation.activeMembers.some((member) => member.principalId === principalId) ||
        settled?.seats.some((seat) => seat.principalId === principalId) ||
        settled?.waiters.some((waiter) => waiter.principalId === principalId);
    if (occupied) {
        return refuse('Release this browser’s existing place before accepting a transfer.');
    }
    const admission = canUseGroupAdmissionCredentials({
        snapshot: toPolicySnapshot(read, command.aggregateRef, now),
        actor: { principalId },
        guestBooking: true,
        nowEpochMs: now
    });
    if (!admission.allowed) {
        return rejectedByGroupPolicy({ command, read, facts, denial: admission });
    }
    const recipient = computeSessionInterestEffect(mutation);
    const source: RuntimeStateGuardedBatchEffect = {
        effectId: 'transferred-session-interest',
        operation: 'update',
        namespace: GROUP_SESSION_INTENTS_NAMESPACE,
        key: groupSessionIntentKey(command.aggregateRef, offer.principalId),
        expectedRevision: offer.intentRevision,
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
        value: JSON.stringify({
            ...command.aggregateRef,
            principalId: offer.principalId,
            reviewedScheduleRevision: schedule.revision,
            transferred: true
        })
    };
    const waitlist = (places.waitlist ?? []).filter((row) => row.principalId !== principalId)
        .map((row) => row.principalId === offer.principalId ? { ...row, principalId } : row);
    const transferred = replaceSessionWaitlist({
        ...places,
        principalIds: places.principalIds.map((id) => id === offer.principalId ? principalId : id)
    }, waitlist);
    return computeSessionWrite(mutation, {
        schedule,
        editsSchedule: false,
        intentEffects: recipient ? [source, recipient] : [source],
        reservations: withPendingTransfers(
            {
                ...command.aggregateRef,
                ...transferred,
                alerts: stored.alerts?.filter((device) => device.principalId !== principalId)
            },
            current.filter((candidate) => candidate !== offer)
        )
    });
}
