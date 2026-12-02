import type { SessionAttendance } from './session-attendance.ts';
import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { decodeEventPushSubscription, type EventPushSubscription } from '../room-events/room-event-alerts.ts';
import type { ApiJsonObject } from '../api-json-value.ts';
import { requireEpoch, requireExactOptionalKeys, requirePositiveInteger, requireRecord } from '../exact-object-decoding.ts';
import type { GroupPolicyReasonCode } from '../group-policy-types.ts';
import type { GroupRef } from '../group-types.ts';
import type { MutationActorInput } from '../state-types.ts';

/** Public room timing; account reservations belong to private server state. */
export interface GroupSessionSchedule {
    readonly seriesId?: string;
    readonly seriesHostId?: string;
    readonly revision: number;
    readonly guestBooking?: true;
    readonly liveStandby?: true;
    readonly startedAtEpochMs?: number;
    readonly startsAtEpochMs: number;
    readonly cancelledAtEpochMs: number | null;
}

export interface GroupSessionTiming {
    readonly phase: 'upcoming' | 'lobby' | 'start-ready' | 'reservations-expired' | 'cancelled';
    readonly lobbyOpensAtEpochMs: number;
    readonly startsAtEpochMs: number;
    readonly reservationsExpireAtEpochMs: number;
}

export const GROUP_SESSION_SCHEDULE_METADATA_KEY = 'rallarSessionSchedule';

/** Absence means unscheduled; a present incomplete or malformed schedule is corruption. */
export function readGroupSessionSchedule(metadata: ApiJsonObject): GroupSessionSchedule | null {
    if (!Object.hasOwn(metadata, GROUP_SESSION_SCHEDULE_METADATA_KEY)) {
        return null;
    }
    const schedule = metadata[GROUP_SESSION_SCHEDULE_METADATA_KEY];
    assertGroupSessionSchedule(schedule);
    return {
        revision: schedule.revision,
        ...(schedule.seriesId !== undefined && { seriesId: schedule.seriesId }),
        ...(schedule.seriesHostId !== undefined && { seriesHostId: schedule.seriesHostId }),
        ...(schedule.startedAtEpochMs !== undefined && { startedAtEpochMs: schedule.startedAtEpochMs }),
        ...(schedule.liveStandby && { liveStandby: true }),
        ...(schedule.guestBooking && { guestBooking: true }),
        startsAtEpochMs: schedule.startsAtEpochMs,
        cancelledAtEpochMs: schedule.cancelledAtEpochMs
    };
}

export function decodeLiveStandby(value: unknown): { readonly liveStandby?: true } {
    if (value === undefined) return {};
    if (value !== true) throw new TypeError('Invalid live standby setting.');
    return { liveStandby: true };
}

export function assertGroupSessionSchedule(value: unknown): asserts value is GroupSessionSchedule {
    const schedule = requireRecord(value, 'Scheduled session');
    requireExactOptionalKeys({ value: schedule, required: ['revision', 'startsAtEpochMs', 'cancelledAtEpochMs'], optional: ['startedAtEpochMs', 'liveStandby', 'guestBooking', 'seriesId', 'seriesHostId'], label: 'Scheduled session' });
    if (schedule.seriesHostId !== undefined) {
        if (schedule.seriesId === undefined) throw new TypeError('A date host requires a series.');
        assertValidRallarRouteId(schedule.seriesHostId);
    }
    if (schedule.seriesId !== undefined) assertValidRallarRouteId(schedule.seriesId);
    decodeLiveStandby(schedule.liveStandby);
    if (schedule.guestBooking !== undefined && schedule.guestBooking !== true) throw new TypeError('Invalid scheduled guest booking policy.');
    requirePositiveInteger(schedule.revision, 'Scheduled session revision');
    assertScheduleTimestamp(schedule.startsAtEpochMs);
    if (schedule.startedAtEpochMs !== undefined) {
        requireEpoch(schedule.startedAtEpochMs, 'Actual scheduled session start');
        if (!schedule.liveStandby || schedule.cancelledAtEpochMs !== null || schedule.startedAtEpochMs < schedule.startsAtEpochMs) {
            throw new TypeError('Invalid start for a standby session.');
        }
    }
    if (schedule.cancelledAtEpochMs !== null) {
        assertScheduleTimestamp(schedule.cancelledAtEpochMs);
    }
}

/** Uses the current attempt clock; reaching the start instant never starts gameplay automatically. */
export function toGroupSessionTiming(schedule: GroupSessionSchedule, nowEpochMs: number): GroupSessionTiming {
    assertGroupSessionSchedule(schedule);
    assertScheduleTimestamp(nowEpochMs);
    const lobbyOpensAtEpochMs = schedule.startsAtEpochMs - 600_000;
    const reservationsExpireAtEpochMs = schedule.startsAtEpochMs + 600_000;
    const phase = schedule.cancelledAtEpochMs !== null
        ? 'cancelled'
        : nowEpochMs < lobbyOpensAtEpochMs
        ? 'upcoming'
        : nowEpochMs < schedule.startsAtEpochMs
        ? 'lobby'
        : nowEpochMs < reservationsExpireAtEpochMs
        ? 'start-ready'
        : 'reservations-expired';
    return { phase, lobbyOpensAtEpochMs, startsAtEpochMs: schedule.startsAtEpochMs, reservationsExpireAtEpochMs };
}

function assertScheduleTimestamp(value: unknown): asserts value is number {
    // Keep both the instant and the reservation deadline representable as JavaScript dates.
    requireEpoch(value, 'Scheduled session timestamp');
    if (value > 8_640_000_000_000_000 - 600_000) {
        throw new TypeError('Scheduled session timestamps must be non-negative, representable integer milliseconds');
    }
}

/** One authenticated account's intent, fenced against the schedule it reviewed. */
export interface GroupSessionChange {
    readonly subscription?: EventPushSubscription;
    readonly action: 'enable-seat-alerts' | 'disable-seat-alerts' | 'reserve' | 'withdraw' | 'wait' | 'accept-offer' | 'reconfirm' | 'reschedule' | 'cancel' | 'confirm-standby' | 'accept-standby' | 'start-session';
    readonly offerRevision?: number;
    readonly previousSeatRoom?: GroupRef;
    readonly previousStandbyRoom?: GroupRef;
    readonly expectedScheduleRevision: number;
    readonly startsAtEpochMs: number | null;
}

export interface ChangeGroupSessionRequest extends MutationActorInput, GroupSessionChange {}

/** Callers own their enclosing request keys; every session intent field is mandatory. */
export function assertGroupSessionChange(value: unknown): asserts value is GroupSessionChange {
    const change = requireRecord(value, 'Session change');
    if (typeof change.action !== 'string' || !['enable-seat-alerts', 'disable-seat-alerts', 'reserve', 'withdraw', 'wait', 'accept-offer', 'reconfirm', 'reschedule', 'cancel', 'confirm-standby', 'accept-standby', 'start-session'].includes(change.action)) {
        throw new TypeError('Session change action is invalid');
    }
    if (change.action === 'enable-seat-alerts') decodeEventPushSubscription(change.subscription);
    else if ('subscription' in change) throw new TypeError('Only notification consent can specify a device.');
    if (change.action === 'accept-offer' || change.action === 'accept-standby') requirePositiveInteger(change.offerRevision, 'Scheduled seat offer revision');
    else if ('offerRevision' in change) throw new TypeError('Only a scheduled offer acceptance identifies an offer.');
    if ('previousSeatRoom' in change) {
        if (change.action !== 'accept-standby') throw new TypeError('Only standby acceptance can release a prior seat.');
        decodeExactGroupRef(change.previousSeatRoom, 'Reviewed prior seat');
    }
    if ('previousStandbyRoom' in change) {
        if (change.action !== 'confirm-standby') throw new TypeError('Only standby confirmation can replace a prior queue.');
        decodeExactGroupRef(change.previousStandbyRoom, 'Reviewed prior standby queue');
    }
    requirePositiveInteger(change.expectedScheduleRevision, 'Expected schedule revision');
    if (change.action === 'reschedule') {
        assertScheduleTimestamp(change.startsAtEpochMs);
    }
    else if (change.startsAtEpochMs !== null) {
        throw new TypeError('Only rescheduling may specify a start time');
    }
}

export interface GroupSessionPreview {
    readonly attendance?: SessionAttendance;
    readonly roomRef: GroupRef;
    readonly displayName: string;
    readonly schedule: GroupSessionSchedule;
    readonly timing: GroupSessionTiming;
    readonly serverNowEpochMs: number;
    readonly maxPlayers: number;
    readonly availableSeats: number;
    readonly participation: 'none' | 'reserved' | 'admitted' | 'needs-confirmation' | 'transferred' | 'waiting' | 'offered' | 'offer-expired' | 'standby-waiting' | 'standby-offered' | 'standby-accepted';
    readonly standbyOpen?: boolean;
    readonly entryByEpochMs?: number;
    readonly previousSeatRoom?: GroupRef;
    readonly previousStandbyRoom?: GroupRef;
    readonly offer?: { readonly revision: number; readonly expiresAtEpochMs: number };
    readonly reconfirmByEpochMs?: number;
    readonly isOrganizer: boolean;
    readonly canReserve: boolean;
    readonly canEnter: boolean;
    readonly admissionDenial: GroupPolicyReasonCode | null;
}

export interface GroupSessionPage {
    readonly sessions: readonly GroupSessionPreview[];
    readonly nextKey: string | null;
}

export interface GroupSessionStartRefusal {
    readonly code: 'session-not-started' | 'session-cancelled';
    readonly message: string;
}

/** The game leader still starts explicitly; this gate never grants leader authority. */
export function groupSessionStartRefusal(metadata: ApiJsonObject, nowEpochMs: number): GroupSessionStartRefusal | null {
    const schedule = readGroupSessionSchedule(metadata);
    if (schedule === null) {
        return null;
    }
    const timing = toGroupSessionTiming(schedule, nowEpochMs);
    if (timing.phase === 'cancelled') {
        return { code: 'session-cancelled', message: 'This scheduled session was cancelled.' };
    }
    if (timing.phase === 'upcoming' || timing.phase === 'lobby') {
        return {
            code: 'session-not-started',
            message: 'Wait until the scheduled start time before starting gameplay.'
        };
    }
    if (schedule.liveStandby && schedule.startedAtEpochMs === undefined) {
        return { code: 'session-not-started', message: 'The host must start the session before gameplay.' };
    }
    return null;
}
