import {
    requireExactOptionalKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { toGroupSessionTiming, type GroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';

import { allocateScheduledSeats, decodeSessionWaitlist, replaceSessionWaitlist, type SessionAllocation, type SessionWaiter } from './group-session-waitlist.ts';
import { decodeSessionOfferWindows, type SessionOfferWindows } from '@shared/api/group-sessions/session-offer-windows.ts';

/** Private account intent, never included in group snapshots or public events. */
export interface GroupSessionReservations {
    readonly waitlist?: readonly SessionWaiter[];
    readonly offerWindows?: SessionOfferWindows;
    readonly scheduleRevision: number;
    readonly principalIds: readonly string[];
}

export interface GroupSessionSeatCountInput {
    readonly maxPlayers?: number;
    readonly schedule: GroupSessionSchedule;
    readonly reservations: GroupSessionReservations;
    readonly activePlayerPrincipalIds: readonly string[];
    readonly nowEpochMs: number;
}

export interface GroupSessionReservationInput extends SessionAllocation {
    readonly action: 'reserve' | 'withdraw' | 'wait' | 'accept-offer' | 'reconfirm';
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
        reason: 'full' | 'schedule-changed' | 'cancelled' | 'reservations-expired' | 'offer-unavailable' | 'reconfirmation-unavailable';
    }>;

export function decodeGroupSessionReservations(value: unknown): GroupSessionReservations {
    const reservations = requireRecord(value, 'Session reservations');
    requireExactOptionalKeys({ value: reservations, required: ['scheduleRevision', 'principalIds'], optional: ['waitlist','offerWindows'], label: 'Session reservations' });
    requirePositiveInteger(reservations.scheduleRevision, 'Reservation schedule revision');
    if (!Array.isArray(reservations.principalIds) || reservations.principalIds.length > 64) {
        throw new TypeError('Session reservations must contain at most 64 accounts');
    }
    const principalIds = reservations.principalIds.map((principalId: unknown) => {
        requireString(principalId, 'Reserved principal');
        return principalId;
    });
    if (new Set(principalIds).size !== principalIds.length) {
        throw new TypeError('Session reservations must contain each account once');
    }
    if ((reservations.waitlist === undefined) !== (reservations.offerWindows === undefined)) throw new TypeError('Scheduled waiters require their offer windows.');
    return { scheduleRevision: Number(reservations.scheduleRevision), principalIds, ...(reservations.waitlist !== undefined && {
        waitlist: decodeSessionWaitlist(reservations.waitlist, principalIds), offerWindows: decodeSessionOfferWindows(reservations.offerWindows)
    }) };
}

export function countGroupSessionOccupiedSeats(reservation: GroupSessionSeatCountInput): number {
    const reservations = requireCurrentReservations(reservation);
    const phase = toGroupSessionTiming(reservation.schedule, reservation.nowEpochMs).phase;
    const activePlayers = new Set(reservation.activePlayerPrincipalIds);
    if (phase !== 'cancelled' && phase !== 'reservations-expired') {
        const queued = new Set<string>();
        for (const row of reservations.waitlist ?? []) {
            if ((row.state === 'waiting' && (row.eligibleUntilEpochMs ?? Infinity) > reservation.nowEpochMs) || (row.state === 'reconfirm-waiter' && row.expiresAtEpochMs > reservation.nowEpochMs)) queued.add(row.principalId);
            if ((row.state === 'offered' || row.state === 'reconfirm-holder') && row.expiresAtEpochMs > reservation.nowEpochMs) activePlayers.add(row.principalId);
        }
        for (const principalId of reservations.principalIds) {
            activePlayers.add(principalId);
        }
        // A delayed wake cannot make a reserved vacancy available to a lobby walk-in.
        if (reservation.maxPlayers !== undefined) {
            for (const id of queued) {
                if (activePlayers.size >= reservation.maxPlayers) break;
                activePlayers.add(id);
            }
        }
    }
    return activePlayers.size;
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
    const mine = waiting.find(row => row.principalId === principalId);
    const others = waiting.filter(row => row.principalId !== principalId);
    const accepted = (next: GroupSessionReservations): GroupSessionReservationResult => ({
        outcome: 'accepted', reservations: allocateScheduledSeats({ ...reservation, reservations: next })
    });
    if (action === 'withdraw') {
        return accepted(replaceSessionWaitlist({ ...reservations, principalIds: reservations.principalIds.filter(id => id !== principalId) }, others));
    }
    if (phase === 'cancelled' || phase === 'reservations-expired') return { outcome: 'denied', reason: phase };
    if (action === 'accept-offer') {
        if (mine?.state !== 'offered' || mine.revision !== reservation.offerRevision ||
            !reservation.reservations.waitlist?.some(row => row.principalId === principalId && row.state === 'offered' && row.revision === mine.revision)) {
            return { outcome: 'denied', reason: 'offer-unavailable' };
        }
        return accepted(replaceSessionWaitlist({ ...reservations, principalIds: [...reservations.principalIds, principalId] }, others));
    }
    if (action === 'reconfirm') {
        if (mine?.state === 'reconfirm-waiter') return accepted(replaceSessionWaitlist(reservations, waiting.map(row => row === mine ? { principalId, state: 'waiting', ...(row.eligibleUntilEpochMs !== undefined && {eligibleUntilEpochMs:row.eligibleUntilEpochMs}) } : row)));
        if (mine?.state !== 'reconfirm-holder') return { outcome: 'denied', reason: 'reconfirmation-unavailable' };
        return accepted(replaceSessionWaitlist({ ...reservations, principalIds: [...reservations.principalIds, principalId] }, others));
    }
    if (reservations.principalIds.includes(principalId) || reservation.activePlayerPrincipalIds.includes(principalId)) return accepted(reservations);
    if (action === 'wait') {
        if (mine && mine.state !== 'expired') return accepted(reservations);
        return accepted(replaceSessionWaitlist(reservations, [...others, { principalId, state: 'waiting', ...(reservation.eligibleUntilEpochMs !== undefined && {eligibleUntilEpochMs:reservation.eligibleUntilEpochMs}) }], reservations.offerWindows ?? reservation.offerWindows));
    }
    if ((mine && mine.state !== 'expired') ||
        countGroupSessionOccupiedSeats({ ...reservation, reservations }) >= reservation.maxPlayers) return { outcome: 'denied', reason: 'full' };
    return accepted(replaceSessionWaitlist({ ...reservations, principalIds: [...reservations.principalIds, principalId] }, others));
}

function requireCurrentReservations(reservation: GroupSessionSeatCountInput): GroupSessionReservations {
    const reservations = decodeGroupSessionReservations({
        scheduleRevision: reservation.reservations.scheduleRevision,
        principalIds: reservation.reservations.principalIds,
        ...(reservation.reservations.waitlist && { waitlist: reservation.reservations.waitlist, offerWindows: reservation.reservations.offerWindows })
    });
    if (reservations.scheduleRevision !== reservation.schedule.revision) {
        throw new TypeError('Stored reservations do not belong to the current schedule revision');
    }
    return reservations;
}
