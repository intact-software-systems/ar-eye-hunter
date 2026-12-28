import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requireRecord
} from '../exact-object-decoding.ts';
import { isRoomGuestDisplayName } from '../room-guests/invitation.ts';

export const NEARBY_ROOM_LIMIT = 20;

export interface NearbyRoom {
    readonly handle: string;
    readonly label: string;
    readonly available: boolean;
    readonly expiresAtEpochMs: number;
}

export interface NearbyRoomObservation {
    readonly observedAtEpochMs: number;
    readonly rooms: readonly NearbyRoom[];
}

export type NearbyRoomRequest =
    | { readonly action: 'advertise'; readonly label: string; }
    | { readonly action: 'renew' | 'stop'; readonly handle: string; };

export type NearbyRoomResult =
    | { readonly status: 'active'; readonly handle: string; readonly expiresAtEpochMs: number; }
    | { readonly status: 'stopped' | 'unavailable' | 'limit'; };

export function decodeNearbyRoomRequest(value: unknown): NearbyRoomRequest {
    const request = requireRecord(value, 'Nearby request');
    const action = requireOneOf(request.action, ['advertise', 'renew', 'stop'], 'Nearby action');
    if (action === 'advertise') {
        requireExactKeys(request, ['action', 'label'], 'Advertisement');
        return { action, label: decodeNearbyLabel(request.label) };
    }
    requireExactKeys(request, ['action', 'handle'], 'Advertisement change');
    return { action, handle: decodeNearbyHandle(request.handle) };
}

export function decodeNearbyRoomResult(value: unknown): NearbyRoomResult {
    const result = requireRecord(value, 'Nearby result');
    const status = requireOneOf(result.status, ['active', 'stopped', 'unavailable', 'limit'], 'Nearby status');
    if (status !== 'active') {
        requireExactKeys(result, ['status'], 'Nearby result');
        return { status };
    }
    requireExactKeys(result, ['status', 'handle', 'expiresAtEpochMs'], 'Active advertisement');
    requireEpoch(result.expiresAtEpochMs, 'Advertisement expiry');
    return { status, handle: decodeNearbyHandle(result.handle), expiresAtEpochMs: result.expiresAtEpochMs };
}

export function decodeNearbyRooms(value: unknown): NearbyRoomObservation {
    const observation = requireRecord(value, 'Nearby observation');
    requireExactKeys(observation, ['observedAtEpochMs', 'rooms'], 'Nearby observation');
    requireEpoch(observation.observedAtEpochMs, 'Nearby observation time');
    if (!Array.isArray(observation.rooms) || observation.rooms.length > NEARBY_ROOM_LIMIT) {
        throw new TypeError('Invalid nearby room list');
    }
    const handles = new Set<string>();
    const rooms = observation.rooms.map((item) => {
        const room = requireRecord(item, 'Nearby room');
        requireExactKeys(room, ['handle', 'label', 'available', 'expiresAtEpochMs'], 'Nearby room');
        requireEpoch(room.expiresAtEpochMs, 'Advertisement expiry');
        const handle = decodeNearbyHandle(room.handle);
        if (typeof room.available !== 'boolean' || handles.has(handle)) {
            throw new TypeError('Invalid or duplicate nearby room');
        }
        handles.add(handle);
        return {
            handle,
            available: room.available,
            label: decodeNearbyLabel(room.label),
            expiresAtEpochMs: room.expiresAtEpochMs
        };
    });
    return { observedAtEpochMs: observation.observedAtEpochMs, rooms };
}

export function decodeNearbyLabel(value: unknown): string {
    if (!isRoomGuestDisplayName(value) || Array.from(value).length > 32 || /\p{Cf}/u.test(value)) {
        throw new TypeError('Choose a short public label of at most 32 characters.');
    }
    return value;
}

export function decodeNearbyHandle(value: unknown): string {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
        throw new TypeError('Invalid nearby handle');
    }
    return value;
}
