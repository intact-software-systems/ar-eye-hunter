import { decodeSessionAttendance } from './session-attendance.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireExactOptionalKeys,
    requireOneOf,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';
import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import { isSameGroupScope } from '../api-type-utils.ts';
import type { GroupRef } from '../group-types.ts';
import { GROUP_POLICY_REASON_CODES } from '../group-policy-types.ts';
import { toCanonicalGroupRef } from '../group-types.ts';
import { assertValidRallarGroupRef } from '../rallar-validation.ts';
import {
    assertGroupSessionSchedule,
    toGroupSessionTiming,
    type GroupSessionPage,
    type GroupSessionPreview,
    type GroupSessionSchedule,
    type GroupSessionTiming
} from './group-session-schedule.ts';

/** Decode only the public projection; private reservation or membership rows are never accepted. */
export function decodeGroupSessionPreview(value: unknown): GroupSessionPreview {
    const preview = requireRecord(value, 'Session preview');
    requireExactOptionalKeys({ value: preview, required: [
        'roomRef',
        'displayName',
        'schedule',
        'timing',
        'serverNowEpochMs',
        'maxPlayers',
        'availableSeats',
        'participation',
        'isOrganizer',
        'canReserve',
        'canEnter',
        'admissionDenial'
    ], optional: ['attendance','offer','reconfirmByEpochMs','standbyOpen','entryByEpochMs','previousStandbyRoom','previousSeatRoom'], label: 'Session preview' });
    const ref = requireRecord(preview.roomRef, 'Session room');
    requireExactKeys(ref, ['applicationId', 'workspaceId', 'groupId'], 'Session room');
    const roomRef = toCanonicalGroupRef(assertValidRallarGroupRef(ref));
    requireString(preview.displayName, 'Session name');
    assertGroupSessionSchedule(preview.schedule);
    requireEpoch(preview.serverNowEpochMs, 'Session server clock');
    const timing = decodeSessionTiming(preview.timing, preview.schedule, preview.serverNowEpochMs);
    requireEpoch(preview.maxPlayers, 'Session capacity');
    requirePositiveInteger(preview.maxPlayers, 'Session capacity');
    requireEpoch(preview.availableSeats, 'Session available seats');
    if (preview.maxPlayers > 64 || preview.availableSeats > preview.maxPlayers) {
        throw new TypeError('Session capacity or available seats are out of range');
    }
    if (
        typeof preview.isOrganizer !== 'boolean' || typeof preview.canReserve !== 'boolean' ||
        typeof preview.canEnter !== 'boolean'
    ) {
        throw new TypeError('Session permissions must be booleans');
    }
    let offer: GroupSessionPreview['offer'];
    if (preview.participation === 'offered' || preview.participation === 'standby-offered') {
        const current = requireRecord(preview.offer, 'Private scheduled offer');
        requireExactKeys(current, ['revision','expiresAtEpochMs'], 'Private scheduled offer');
        requirePositiveInteger(current.revision, 'Scheduled offer revision');
        requireEpoch(current.expiresAtEpochMs, 'Scheduled offer expiry');
        offer = { revision: Number(current.revision), expiresAtEpochMs: current.expiresAtEpochMs };
    } else if (preview.offer !== undefined) throw new TypeError('Only the offered player can see a scheduled offer.');
    if (preview.reconfirmByEpochMs !== undefined) {
        requireEpoch(preview.reconfirmByEpochMs, 'Reconfirmation deadline');
        if (preview.participation !== 'needs-confirmation') throw new TypeError('A reconfirmation deadline requires a pending decision.');
    }
    if (preview.standbyOpen !== undefined && typeof preview.standbyOpen !== 'boolean') throw new TypeError('Invalid standby status.');
    if (preview.participation === 'standby-accepted') requireEpoch(preview.entryByEpochMs, 'Standby entry deadline');
    else if ('entryByEpochMs' in preview) throw new TypeError('An entry deadline requires an accepted standby seat.');
    if (preview.previousSeatRoom !== undefined && preview.participation !== 'standby-offered') {
        throw new TypeError('Only an offered player can release a previous seat.');
    }
    const priorRoom = (field: 'previousSeatRoom' | 'previousStandbyRoom'): GroupRef => {
        const ref = decodeExactGroupRef(preview[field], 'Previous room');
        if (!isSameGroupScope(ref, roomRef) || ref.groupId === roomRef.groupId) throw new TypeError('Invalid previous room.');
        return ref;
    };
    return {
        ...(preview.standbyOpen !== undefined && { standbyOpen: preview.standbyOpen }),
        ...(typeof preview.entryByEpochMs === 'number' && { entryByEpochMs: preview.entryByEpochMs }),
        ...(preview.previousSeatRoom !== undefined && { previousSeatRoom: priorRoom('previousSeatRoom') }),
        ...(preview.previousStandbyRoom !== undefined && { previousStandbyRoom: priorRoom('previousStandbyRoom') }),
        ...(preview.attendance !== undefined && { attendance: decodeSessionAttendance(preview.attendance) }),
        ...(offer && { offer }),
        ...(preview.reconfirmByEpochMs !== undefined && { reconfirmByEpochMs: preview.reconfirmByEpochMs }),
        roomRef,
        displayName: preview.displayName,
        schedule: { ...preview.schedule },
        timing,
        serverNowEpochMs: preview.serverNowEpochMs,
        maxPlayers: preview.maxPlayers,
        availableSeats: preview.availableSeats,
        participation: requireOneOf(
            preview.participation,
            ['none', 'reserved', 'admitted', 'needs-confirmation', 'transferred', 'waiting', 'offered', 'offer-expired', 'standby-waiting', 'standby-offered', 'standby-accepted'],
            'Session participation'
        ),
        isOrganizer: preview.isOrganizer,
        canReserve: preview.canReserve,
        canEnter: preview.canEnter,
        admissionDenial: preview.admissionDenial === null
            ? null
            : requireOneOf(preview.admissionDenial, GROUP_POLICY_REASON_CODES, 'Session admission denial')
    };
}

function decodeSessionTiming(value: unknown, schedule: GroupSessionSchedule, nowEpochMs: number): GroupSessionTiming {
    const timing = toGroupSessionTiming(schedule, nowEpochMs);
    const receivedTiming = requireRecord(value, 'Session timing');
    requireExactKeys(receivedTiming, Object.keys(timing), 'Session timing');
    if (Object.entries(timing).some(([key, expected]) => receivedTiming[key] !== expected)) {
        throw new TypeError('Session timing differs from its schedule and server clock');
    }
    return timing;
}

export function decodeGroupSessionPage(value: unknown): GroupSessionPage {
    const page = requireRecord(value, 'Session page');
    requireExactKeys(page, ['sessions', 'nextKey'], 'Session page');
    if (!Array.isArray(page.sessions) || page.sessions.length > 32) {
        throw new TypeError('Session page must contain at most 32 sessions');
    }
    const sessions = Array.from(page.sessions, decodeGroupSessionPreview);
    if (new Set(sessions.map((session) => JSON.stringify(session.roomRef))).size !== sessions.length) {
        throw new TypeError('Session page repeats a room');
    }
    if (page.nextKey !== null) {
        requireString(page.nextKey, 'Session page cursor');
    }
    return { sessions, nextKey: page.nextKey };
}
