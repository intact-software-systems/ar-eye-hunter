import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import { isApiJsonObject } from '../api-json-value.ts';
import { isSameGroupScope } from '../api-type-utils.ts';
import { requireEpoch, requireExactKeys, requireRecord } from '../exact-object-decoding.ts';
import type { GroupRef } from '../group-types.ts';
import { decodeSearchId } from '../matchmaking/matchmaking-request.ts';
import { validateRallarGroupRef } from '../rallar-validation.ts';
import type { StateScope } from '../state-types.ts';
import { isRoomGuestAccess, type RoomGuestAccess } from './invitation.ts';

export interface CreateTemporaryRoom {
    readonly guestSecret: string;
    readonly invitationVerifier: string;
    readonly displayName?: string;
    readonly capacity?: number;
}

export interface CreateGuestEvent extends CreateTemporaryRoom {
    readonly courtActivities?: readonly string[];
    readonly courtCapacities: readonly number[];
    readonly lifetimeMs?: number;
    readonly match?: GuestEventMatch;
}

export function assertGuestCourtActivities(
    activities: unknown,
    count: number,
    match: unknown
): asserts activities is readonly string[] {
    if (
        match !== undefined || !Array.isArray(activities) || activities.length !== count ||
        activities.some((activity) => typeof activity !== 'string' || !activity)
    ) {
        throw new TypeError('Only ordinary events may choose one activity per court.');
    }
}

export interface GuestEventMatch {
    readonly source: GroupRef;
    readonly searchId: string;
    readonly expiresAtEpochMs: number;
}

/** Hosting accepts one proposal in the lobby's scope. Only the bearer identifies the manager. */
export function decodeGuestEventMatch(value: unknown, scope: StateScope): GuestEventMatch {
    const match = requireRecord(value, 'Guest event match');
    requireExactKeys(match, ['source', 'searchId', 'expiresAtEpochMs'], 'Guest event match');
    const source = decodeExactGroupRef(match.source, 'Match source');
    if (!isSameGroupScope(source, scope)) {
        throw new TypeError('The matched gathering belongs to a different workspace.');
    }
    requireEpoch(match.expiresAtEpochMs, 'Proposal deadline');
    return { source, searchId: decodeSearchId(match.searchId), expiresAtEpochMs: match.expiresAtEpochMs };
}

export interface TemporaryRoomAdmission {
    readonly room: GroupRef;
    readonly access: RoomGuestAccess;
}

export interface RoomGuestPreview {
    readonly displayName: string;
    readonly capacity: number | null;
    readonly availableSeats: number | null;
}

export function isTemporaryRoomAdmission(value: unknown): value is TemporaryRoomAdmission {
    return isApiJsonObject(value) && validateRallarGroupRef(value.room).ok && isRoomGuestAccess(value.access);
}

export function isRoomGuestPreview(value: unknown): value is RoomGuestPreview {
    if (!isApiJsonObject(value) || typeof value.displayName !== 'string') {
        return false;
    }
    if (value.capacity === null) {
        return value.availableSeats === null;
    }
    return typeof value.capacity === 'number' && Number.isSafeInteger(value.capacity) && value.capacity > 0 &&
        typeof value.availableSeats === 'number' && Number.isSafeInteger(value.availableSeats) &&
        value.availableSeats >= 0 && value.availableSeats <= value.capacity;
}
