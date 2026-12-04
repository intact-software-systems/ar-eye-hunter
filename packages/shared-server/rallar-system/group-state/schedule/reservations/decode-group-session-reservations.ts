import {
    requireEpoch,
    requireExactKeys,
    requireExactOptionalKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { decodeSessionOfferWindows } from '@shared/api/group-sessions/session-offer-windows.ts';
import type { GroupSessionSeatCountInput } from './count-group-session-occupied-seats.ts';
import type { GroupSessionReservations } from './group-session-reservations.ts';
import type { SessionWaiter } from './group-session-waitlist.ts';

// A full 64-player roster can have another full roster waiting for the same date.
export const MAX_SCHEDULED_PLACES = 128;

export function decodeGroupSessionReservations(value: unknown): GroupSessionReservations {
    const reservations = requireRecord(value, 'Session reservations');
    requireExactOptionalKeys({
        value: reservations,
        required: ['scheduleRevision', 'principalIds'],
        optional: ['waitlist', 'offerWindows', 'standbyPriorityUntilEpochMs'],
        label: 'Session reservations'
    });
    requirePositiveInteger(reservations.scheduleRevision, 'Reservation schedule revision');
    if (!Array.isArray(reservations.principalIds) || reservations.principalIds.length > 64) {
        throw new TypeError('Session reservations must contain at most 64 accounts');
    }
    const principalIds: string[] = [];
    for (const principalId of reservations.principalIds) {
        requireString(principalId, 'Reserved principal');
        principalIds.push(principalId);
    }
    if (new Set(principalIds).size !== principalIds.length) {
        throw new TypeError('Session reservations must contain each account once');
    }
    if ((reservations.waitlist === undefined) !== (reservations.offerWindows === undefined)) {
        throw new TypeError('Scheduled waiters require their offer windows.');
    }
    const {standbyPriorityUntilEpochMs} = reservations;
    if (standbyPriorityUntilEpochMs !== undefined) requireEpoch(standbyPriorityUntilEpochMs, 'Standby priority deadline');
    return {
        ...(standbyPriorityUntilEpochMs !== undefined && {standbyPriorityUntilEpochMs}),
        scheduleRevision: Number(reservations.scheduleRevision),
        principalIds,
        ...(reservations.waitlist !== undefined && {
            waitlist: decodeSessionWaitlist(reservations.waitlist, principalIds),
            offerWindows: decodeSessionOfferWindows(reservations.offerWindows)
        })
    };
}

function decodeSessionWaitlist(value: unknown, booked: readonly string[]): SessionWaiter[] {
    if (!Array.isArray(value) || !value.length || booked.length + value.length > MAX_SCHEDULED_PLACES) {
        throw new TypeError('A stored waitlist must fit the scheduled place limit.');
    }
    const seen = new Set(booked);
    return value.map((item) => {
        const row = requireRecord(item, 'Scheduled waiter');
        requireString(row.principalId, 'Scheduled waiter identity');
        if (seen.has(row.principalId)) {
            throw new TypeError('A player can hold only one scheduled place.');
        }
        seen.add(row.principalId);
        const { eligibleUntilEpochMs, ...fields } = row;
        if (eligibleUntilEpochMs !== undefined) {
            requireEpoch(eligibleUntilEpochMs, 'Scheduled invitation expiry');
        }
        const eligibility = eligibleUntilEpochMs !== undefined ? { eligibleUntilEpochMs } : {};
        const { principalId, state } = row;
        if (state === 'standby-waiting') {
            requireExactKeys(fields,['principalId','state','scheduled'],'Confirmed standby waiter');
            if (typeof row.scheduled !== 'boolean') throw new TypeError('Standby priority must be explicit.');
            return {...eligibility,principalId,state,scheduled:row.scheduled};
        }
        if (state === 'waiting' || state === 'expired' || state === 'standby-invited') {
            requireExactKeys(fields, ['principalId', 'state'], 'Scheduled waiter');
            return { ...eligibility, principalId, state };
        }
        requireEpoch(row.expiresAtEpochMs, 'Scheduled seat deadline');
        if (state === 'offered' || state === 'standby-offered') {
            requireExactKeys(fields, ['principalId', 'state', 'revision', 'expiresAtEpochMs'], 'Scheduled seat offer');
            requirePositiveInteger(row.revision, 'Scheduled seat offer revision');
            return {
                ...eligibility,
                principalId,
                state,
                revision: Number(row.revision),
                expiresAtEpochMs: row.expiresAtEpochMs
            };
        }
        if (state !== 'reconfirm-waiter' && state !== 'reconfirm-holder' && state !== 'standby-accepted') {
            throw new TypeError('Unknown scheduled waitlist state.');
        }
        requireExactKeys(fields, ['principalId', 'state', 'expiresAtEpochMs'], 'Scheduled reconfirmation');
        return { ...eligibility, principalId, state, expiresAtEpochMs: row.expiresAtEpochMs };
    });
}

export function requireCurrentReservations(reservation: GroupSessionSeatCountInput): GroupSessionReservations {
    const reservations = decodeGroupSessionReservations({
        ...(reservation.reservations.standbyPriorityUntilEpochMs !== undefined && {standbyPriorityUntilEpochMs:reservation.reservations.standbyPriorityUntilEpochMs}),
        scheduleRevision: reservation.reservations.scheduleRevision,
        principalIds: reservation.reservations.principalIds,
        ...(reservation.reservations.waitlist &&
            { waitlist: reservation.reservations.waitlist, offerWindows: reservation.reservations.offerWindows })
    });
    if (reservations.scheduleRevision !== reservation.schedule.revision) {
        throw new TypeError('Stored reservations do not belong to the current schedule revision');
    }
    return reservations;
}
