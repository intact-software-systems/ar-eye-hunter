import { requireExactKeys, requireOneOf, requireRecord, requireString } from '../exact-object-decoding.ts';
import { isRoomGuestAccess, isRoomGuestDisplayName, type RoomGuestAccess } from '../room-guests/invitation.ts';
import { decodeNearbyHandle } from './nearby-room.ts';

export interface NearbyApplicant {
    readonly application: string;
    readonly displayName: string;
}

export type NearbyAdmissionResult =
    | { readonly status: 'pending'; readonly application: string; }
    | { readonly status: 'approved' | 'declined' | 'cancelled' | 'full' | 'unavailable'; };

export type NearbyAdmissionStatus =
    | { readonly status: 'pending' | 'declined' | 'cancelled' | 'unavailable'; }
    | { readonly status: 'admitted'; readonly access: RoomGuestAccess; };

export type NearbyAdmissionRequest =
    | {
        readonly action: 'request';
        readonly handle: string;
        readonly displayName: string;
        readonly guestSecret: string;
    }
    | { readonly action: 'cancel'; readonly application: string; readonly guestSecret: string; }
    | { readonly action: 'approve' | 'decline'; readonly application: string; };

export function decodeNearbyApplication(value: unknown): string {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
        throw new TypeError('Invalid nearby application');
    }
    return value;
}

export function decodeApplicantName(value: unknown): string {
    if (!isRoomGuestDisplayName(value)) {
        throw new TypeError('Invalid guest display name');
    }
    return value;
}

export function decodeNearbyAdmissionRequest(value: unknown): NearbyAdmissionRequest {
    const body = requireRecord(value, 'Nearby admission');
    const action = requireOneOf(body.action, ['request', 'approve', 'decline', 'cancel'], 'Nearby admission action');
    if (action === 'request') {
        requireExactKeys(body, ['action', 'handle', 'displayName', 'guestSecret'], 'Nearby application');
        requireString(body.guestSecret, 'Guest proof');
        return {
            action,
            handle: decodeNearbyHandle(body.handle),
            displayName: decodeApplicantName(body.displayName),
            guestSecret: body.guestSecret
        };
    }
    const application = decodeNearbyApplication(body.application);
    if (action === 'cancel') {
        requireExactKeys(body, ['action', 'application', 'guestSecret'], 'Withdraw application');
        requireString(body.guestSecret, 'Guest proof');
        return { action, application, guestSecret: body.guestSecret };
    }
    requireExactKeys(body, ['action', 'application'], 'Host decision');
    return { action, application };
}

export function decodeNearbyAdmissionResult(value: unknown): NearbyAdmissionResult {
    const result = requireRecord(value, 'Nearby admission result');
    const status = requireOneOf(
        result.status,
        ['pending', 'approved', 'declined', 'cancelled', 'full', 'unavailable'],
        'Nearby outcome'
    );
    if (status === 'pending') {
        requireExactKeys(result, ['status', 'application'], 'Pending application');
        return { status, application: decodeNearbyApplication(result.application) };
    }
    requireExactKeys(result, ['status'], 'Admission decision');
    return { status };
}

export function decodeNearbyAdmissionStatus(value: unknown): NearbyAdmissionStatus {
    const result = requireRecord(value, 'Nearby admission status');
    const status = requireOneOf(
        result.status,
        ['pending', 'admitted', 'declined', 'cancelled', 'unavailable'],
        'Nearby application state'
    );
    if (status === 'admitted') {
        requireExactKeys(result, ['status', 'access'], 'Guest admission');
        if (!isRoomGuestAccess(result.access)) {
            throw new TypeError('Invalid guest access');
        }
        return { status, access: result.access };
    }
    requireExactKeys(result, ['status'], 'Application state');
    return { status };
}

export function decodeNearbyApplicants(value: unknown): readonly NearbyApplicant[] {
    if (!Array.isArray(value)) {
        throw new TypeError('Expected nearby applications');
    }
    return value.map((item) => {
        const record = requireRecord(item, 'Nearby visitor');
        requireExactKeys(record, ['application', 'displayName'], 'Nearby visitor');
        return {
            application: decodeNearbyApplication(record.application),
            displayName: decodeApplicantName(record.displayName)
        };
    });
}
