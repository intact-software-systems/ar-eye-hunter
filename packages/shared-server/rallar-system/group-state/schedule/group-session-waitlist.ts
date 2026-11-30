import { requireEpoch, requireExactKeys, requirePositiveInteger, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import { toGroupSessionTiming, type GroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { DEFAULT_SESSION_OFFER_WINDOWS, type SessionOfferWindows } from '@shared/api/group-sessions/session-offer-windows.ts';
import type { GroupSessionReservations } from './group-session-reservations.ts';

/** Array order is the original queue order, including any outstanding offer. */
export type SessionWaiter = { readonly eligibleUntilEpochMs?: number } & (
    | { readonly principalId: string; readonly state: 'waiting' | 'expired' }
    | { readonly principalId: string; readonly state: 'offered'; readonly revision: number; readonly expiresAtEpochMs: number }
    | { readonly principalId: string; readonly state: 'reconfirm-holder' | 'reconfirm-waiter'; readonly expiresAtEpochMs: number });

export function decodeSessionWaitlist(value: unknown, booked: readonly string[]): SessionWaiter[] {
    if (!Array.isArray(value) || !value.length) throw new TypeError('A stored waitlist requires entries.');
    const seen = new Set(booked);
    return value.map(item => {
        const row = requireRecord(item, 'Scheduled waiter');
        requireString(row.principalId, 'Scheduled waiter identity');
        if (seen.has(row.principalId)) throw new TypeError('A player can hold only one scheduled place.');
        seen.add(row.principalId);
        const { eligibleUntilEpochMs, ...fields } = row;
        if (eligibleUntilEpochMs !== undefined) requireEpoch(eligibleUntilEpochMs, 'Scheduled invitation expiry');
        const eligibility = eligibleUntilEpochMs !== undefined ? {eligibleUntilEpochMs} : {};
        const { principalId, state } = row;
        if (state === 'waiting' || state === 'expired') {
            requireExactKeys(fields, ['principalId', 'state'], 'Scheduled waiter');
            return { ...eligibility, principalId, state };
        }
        requireEpoch(row.expiresAtEpochMs, 'Scheduled seat deadline');
        if (state === 'offered') {
            requireExactKeys(fields, ['principalId', 'state', 'revision', 'expiresAtEpochMs'], 'Scheduled seat offer');
            requirePositiveInteger(row.revision, 'Scheduled seat offer revision');
            return { ...eligibility, principalId, state, revision: Number(row.revision), expiresAtEpochMs: row.expiresAtEpochMs };
        }
        if (state !== 'reconfirm-waiter' && state !== 'reconfirm-holder') throw new TypeError('Unknown scheduled waitlist state.');
        requireExactKeys(fields, ['principalId', 'state', 'expiresAtEpochMs'], 'Scheduled reconfirmation');
        return { ...eligibility, principalId, state, expiresAtEpochMs: row.expiresAtEpochMs };
    });
}

export function transferableSessionPrincipals(reservations: GroupSessionReservations, now: number): string[] {
    return [...reservations.principalIds, ...(reservations.waitlist ?? []).filter(row =>
        (row.eligibleUntilEpochMs ?? Infinity) > now && (row.state === 'waiting' || (row.state === 'offered' && row.expiresAtEpochMs > now))).map(row => row.principalId)];
}

export function sessionOfferDeadline(schedule: GroupSessionSchedule, now: number, windows: SessionOfferWindows): number {
    const window = schedule.startsAtEpochMs - now > 86_400_000 ? windows.farMs : windows.nearMs;
    return Math.min(toGroupSessionTiming(schedule, now).reservationsExpireAtEpochMs, now + window);
}

export function replaceSessionWaitlist(
    reservations: GroupSessionReservations, waitlist: readonly SessionWaiter[], windows = reservations.offerWindows ?? DEFAULT_SESSION_OFFER_WINDOWS
): GroupSessionReservations {
    const { waitlist: _queue, offerWindows: _windows, ...rest } = reservations;
    return waitlist.length ? { ...rest, waitlist, offerWindows: windows } : rest;
}

export interface SessionAllocation {
    readonly schedule: GroupSessionSchedule;
    readonly reservations: GroupSessionReservations;
    readonly activePlayerPrincipalIds: readonly string[];
    readonly maxPlayers: number;
    readonly nowEpochMs: number;
    readonly cutoffEpochMs?: number;
    readonly allocationRevision?: number;
    readonly offerWindows?: SessionOfferWindows;
}

/** Claim, withdrawal, membership departure and the durable wake all use this allocator. */
export function allocateScheduledSeats(input: SessionAllocation): GroupSessionReservations {
    const { reservations, nowEpochMs, schedule } = input;
    if (!reservations.waitlist?.length) return reservations;
    const active = new Set(input.activePlayerPrincipalIds);
    const occupied = new Set([...active, ...reservations.principalIds]);
    const waitlist: SessionWaiter[] = [];
    for (const row of reservations.waitlist) {
        if (active.has(row.principalId)) continue;
        if ((row.eligibleUntilEpochMs ?? Infinity) <= nowEpochMs && row.state !== 'offered') continue;
        if ('expiresAtEpochMs' in row && row.expiresAtEpochMs <= nowEpochMs) {
            if (row.state === 'offered') waitlist.push({ principalId: row.principalId, state: 'expired' });
            continue;
        }
        if (row.state === 'offered' || row.state === 'reconfirm-holder') occupied.add(row.principalId);
        waitlist.push(row);
    }
    const windows = reservations.offerWindows ?? input.offerWindows ?? DEFAULT_SESSION_OFFER_WINDOWS;
    const cutoff = Math.min(input.cutoffEpochMs ?? Infinity, sessionOfferDeadline(schedule, nowEpochMs, windows));
    let available = schedule.cancelledAtEpochMs === null && cutoff > nowEpochMs ? input.maxPlayers - occupied.size : 0;
    for (const [index, row] of waitlist.entries()) {
        if (available <= 0) break;
        if (row.state === 'reconfirm-waiter') {
            available--;
            continue;
        }
        if (row.state !== 'waiting') continue;
        requirePositiveInteger(input.allocationRevision, 'Scheduled offer allocation revision');
        waitlist[index] = { ...row, state: 'offered', revision: Number(input.allocationRevision), expiresAtEpochMs: Math.min(cutoff,row.eligibleUntilEpochMs ?? Infinity) };
        available--;
    }
    return replaceSessionWaitlist(reservations, waitlist, windows);
}

export function rescheduleReservations(previous: GroupSessionReservations, schedule: GroupSessionSchedule, now: number, windows = previous.offerWindows ?? DEFAULT_SESSION_OFFER_WINDOWS, cutoffEpochMs?: number): GroupSessionReservations {
    const expiresAtEpochMs = Math.min(cutoffEpochMs ?? Infinity, sessionOfferDeadline(schedule, now, windows));
    const prior = (previous.waitlist ?? []).filter(row => row.state !== 'expired' && (row.eligibleUntilEpochMs ?? Infinity) > now && (!('expiresAtEpochMs' in row) || row.expiresAtEpochMs > now));
    const holders = [...previous.principalIds, ...prior.filter(row => row.state === 'reconfirm-holder').map(row => row.principalId)];
    return replaceSessionWaitlist({ scheduleRevision: schedule.revision, principalIds: [] }, [
        ...holders.map(principalId => ({ principalId, state: 'reconfirm-holder' as const, expiresAtEpochMs })),
        ...prior.filter(row => row.state !== 'reconfirm-holder').map(row => ({ principalId: row.principalId, state: 'reconfirm-waiter' as const, expiresAtEpochMs: Math.min(expiresAtEpochMs,row.eligibleUntilEpochMs ?? Infinity), ...(row.eligibleUntilEpochMs !== undefined && {eligibleUntilEpochMs:row.eligibleUntilEpochMs}) }))
    ], windows);
}
