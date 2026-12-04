import {
    requirePositiveInteger,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import { allocateLiveStandby } from './live-standby-allocation.ts';
import { changeStandbyPlace } from './change-standby-place.ts';
import { countGroupSessionOccupiedSeats } from './count-group-session-occupied-seats.ts';
import { MAX_SCHEDULED_PLACES, requireCurrentReservations } from './decode-group-session-reservations.ts';

import type { SessionOfferWindows } from '@shared/api/group-sessions/session-offer-windows.ts';
import {
    allocateAdvanceSeats,
    replaceSessionWaitlist,
    type SessionAllocation,
    type SessionWaiter
} from './group-session-waitlist.ts';

/** Private account intent, never included in group snapshots or public events. */
export interface GroupSessionReservations {
    readonly standbyPriorityUntilEpochMs?: number;
    readonly waitlist?: readonly SessionWaiter[];
    readonly offerWindows?: SessionOfferWindows;
    readonly scheduleRevision: number;
    readonly principalIds: readonly string[];
}

export interface GroupSessionReservationInput extends SessionAllocation {
    readonly action: 'reserve' | 'withdraw' | 'wait' | 'accept-offer' | 'reconfirm' | 'confirm-standby' | 'accept-standby';
    readonly eligibleUntilEpochMs?: number;
    readonly offerRevision?: number;
    readonly principalId: string;
    readonly expectedScheduleRevision: number;
    readonly maxPlayers: number;
}

export type GroupSessionReservationResult =
    | Readonly<{ outcome: 'accepted'; reservations: GroupSessionReservations; }>
    | Readonly<{
        outcome: 'denied';
        reason:
            | 'standby-unavailable'
            | 'full'
            | 'schedule-changed'
            | 'cancelled'
            | 'reservations-expired'
            | 'offer-unavailable'
            | 'reconfirmation-unavailable';
    }>;

/** Claims, withdrawals, admissions, transfers and deadline delivery settle the same capacity. */
export function allocateScheduledSeats(input: SessionAllocation): GroupSessionReservations {
    if (input.schedule.liveStandby && input.nowEpochMs >= toGroupSessionTiming(input.schedule,input.nowEpochMs).lobbyOpensAtEpochMs) {
        return allocateLiveStandby(input).reservations;
    }
    return allocateAdvanceSeats(input);
}

export function computeGroupSessionReservation(
    reservation: GroupSessionReservationInput
): GroupSessionReservationResult {
    requireCurrentReservations(reservation);
    requireString(reservation.principalId, 'Reserving principal');
    requirePositiveInteger(reservation.expectedScheduleRevision, 'Expected schedule revision');
    requirePositiveInteger(reservation.maxPlayers, 'Scheduled player capacity');
    if (reservation.maxPlayers > 64) {
        throw new TypeError('Scheduled player capacity must be at most 64');
    }
    const phase = toGroupSessionTiming(reservation.schedule, reservation.nowEpochMs).phase;
    if (reservation.expectedScheduleRevision !== reservation.schedule.revision) {
        return { outcome: 'denied', reason: 'schedule-changed' };
    }
    const reservations = allocateScheduledSeats(reservation);
    const { principalId, action } = reservation;
    const waiting = reservations.waitlist ?? [];
    const mine = waiting.find((row) => row.principalId === principalId);
    let others = waiting.filter((row) => row.principalId !== principalId);
    const accepted = (next: GroupSessionReservations): GroupSessionReservationResult => ({
        outcome: 'accepted',
        reservations: allocateScheduledSeats({ ...reservation, reservations: next })
    });
    if (action === 'accept-standby' && !reservation.reservations.waitlist?.some(row =>
        row.principalId === principalId && row.state === 'standby-offered' && row.revision === reservation.offerRevision
    )) {
        return {outcome:'denied',reason:'offer-unavailable'};
    }
    if (action === 'confirm-standby' || action === 'accept-standby') {
        return changeStandbyPlace({ ...reservation, reservations }, mine, action);
    }
    if (action === 'withdraw') {
        return accepted(
            replaceSessionWaitlist({
                ...reservations,
                principalIds: reservations.principalIds.filter((id) => id !== principalId)
            }, others)
        );
    }
    if (phase === 'cancelled' || phase === 'reservations-expired') {
        return { outcome: 'denied', reason: phase };
    }
    if (action === 'accept-offer') {
        if (
            mine?.state !== 'offered' || mine.revision !== reservation.offerRevision ||
            !reservation.reservations.waitlist?.some((row) =>
                row.principalId === principalId && row.state === 'offered' && row.revision === mine.revision
            )
        ) {
            return { outcome: 'denied', reason: 'offer-unavailable' };
        }
        return accepted(
            replaceSessionWaitlist(
                { ...reservations, principalIds: [...reservations.principalIds, principalId] },
                others
            )
        );
    }
    if (action === 'reconfirm') {
        if (mine?.state === 'reconfirm-waiter') {
            return accepted(
                replaceSessionWaitlist(
                    reservations,
                    waiting.map((row) =>
                        row === mine
                            ? {
                                principalId,
                                state: 'waiting',
                                ...(row.eligibleUntilEpochMs !== undefined &&
                                    { eligibleUntilEpochMs: row.eligibleUntilEpochMs })
                            }
                            : row
                    )
                )
            );
        }
        if (mine?.state !== 'reconfirm-holder') {
            return { outcome: 'denied', reason: 'reconfirmation-unavailable' };
        }
        return accepted(
            replaceSessionWaitlist(
                { ...reservations, principalIds: [...reservations.principalIds, principalId] },
                others
            )
        );
    }
    if (reservations.principalIds.includes(principalId) || reservation.activePlayerPrincipalIds.includes(principalId)) {
        return accepted(reservations);
    }
    if (!mine && reservations.principalIds.length + others.length >= MAX_SCHEDULED_PLACES) {
        const expired = others.find((row) => row.state === 'expired');
        if (!expired) {
            return { outcome: 'denied', reason: 'full' };
        }
        others = others.filter((row) => row !== expired);
    }
    if ((action === 'reserve' || action === 'wait') && reservation.schedule.liveStandby && phase !== 'upcoming') {
        return { outcome: 'denied', reason: 'standby-unavailable' };
    }
    if (action === 'wait') {
        if (mine && mine.state !== 'expired') {
            return accepted(reservations);
        }
        return accepted(
            replaceSessionWaitlist(reservations, [...others, {
                principalId,
                state: 'waiting',
                ...(reservation.eligibleUntilEpochMs !== undefined &&
                    { eligibleUntilEpochMs: reservation.eligibleUntilEpochMs })
            }], reservations.offerWindows ?? reservation.offerWindows)
        );
    }
    if (
        (mine && mine.state !== 'expired') ||
        countGroupSessionOccupiedSeats({ ...reservation, reservations }) >= reservation.maxPlayers
    ) {
        return { outcome: 'denied', reason: 'full' };
    }
    return accepted(
        replaceSessionWaitlist({ ...reservations, principalIds: [...reservations.principalIds, principalId] }, others)
    );
}
