import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeBase64Url, toBase64Url } from '@shared/encoding/base64url.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

export const ROOM_GUEST_TOKEN_PREFIX = 'guest.v1.';
const GUEST_SECRET = /^[0-9a-f]{64}$/u;

interface RoomGuestIdentity {
    readonly clientId: string;
    readonly sessionId: string;
}

interface ScopedRoomGuestIdentity extends RoomGuestIdentity {
    readonly seatBinding?: 'court' | 'booking';
    readonly roomRef: GroupRef;
}

interface RoomGuestCredential extends RoomGuestIdentity {
    readonly accessToken: string;
}

/** Reconstructs a browser's credential after a lost admission response, without storing its secret. */
export async function toRoomGuestCredential(ref: GroupRef, guestSecret: string): Promise<RoomGuestCredential> {
    if (!GUEST_SECRET.test(guestSecret) || guestSecret.length !== 64) {
        throw new TypeError('A guest secret must be 32 bytes encoded as lowercase hexadecimal.');
    }
    const roomRef = decodeExactGroupRef(ref, 'Guest');
    const payload = JSON.stringify([roomRef, guestSecret]);
    return {
        ...await deriveRoomGuestIdentity(payload),
        accessToken: ROOM_GUEST_TOKEN_PREFIX + toBase64Url(new TextEncoder().encode(payload))
    };
}

/** A booking proof identifies one player in its workspace. Only a one-room derived secret enters the bearer. */
export async function toBookingGuestCredential(ref: GroupRef, guestSecret: string): Promise<RoomGuestCredential> {
    if (!GUEST_SECRET.test(guestSecret) || guestSecret.length !== 64) {
        throw new TypeError('Invalid guest booking proof.');
    }
    const room = decodeExactGroupRef(ref, 'Booked room');
    const clientId = 'guest-' +
        await guestDigest('booking-principal', JSON.stringify([room.applicationId, room.workspaceId, guestSecret]));
    const seatSecret = await guestDigest('booking-seat', JSON.stringify([room, guestSecret]));
    return boundSeatCredential({ room, clientId, secret: seatSecret, binding: 'booking' });
}

/** Separate seat secret: knowledge of a court token cannot reconstruct the event lobby token. */
export async function toEventCourtGuestCredential(
    room: GroupRef,
    clientId: string,
    secret: string
): Promise<RoomGuestCredential> {
    return boundSeatCredential({ room, clientId, secret, binding: 'court' });
}

interface BoundSeat {
    readonly room: GroupRef;
    readonly clientId: string;
    readonly secret: string;
    readonly binding: 'court' | 'booking';
}

async function boundSeatCredential({ room, clientId, secret, binding }: BoundSeat): Promise<RoomGuestCredential> {
    if (!/^guest-[0-9a-f]{64}$/u.test(clientId) || secret.length !== 64 || !GUEST_SECRET.test(secret)) {
        throw new TypeError('Seat admission requires a guest and a distinct 32-byte seat secret.');
    }
    const fields = [decodeExactGroupRef(room, 'Guest seat'), secret, clientId];
    if (binding === 'booking') {
        fields.push(binding);
    }
    const payload = JSON.stringify(fields);
    return {
        clientId,
        sessionId: 'guest-session-' + await guestDigest(binding, payload),
        accessToken: ROOM_GUEST_TOKEN_PREFIX + toBase64Url(new TextEncoder().encode(payload))
    };
}

/** Identifies a candidate guest by the exact text that was issued. Authorization still requires a current matching seat in the scoped room. */
export async function readRoomGuestCredential(token: string): Promise<ScopedRoomGuestIdentity | undefined> {
    if (!token.startsWith(ROOM_GUEST_TOKEN_PREFIX)) {
        return undefined;
    }
    const bytes = decodeBase64Url(token.slice(ROOM_GUEST_TOKEN_PREFIX.length)).right;
    if (!bytes) {
        return undefined;
    }
    try {
        const fields: ApiJsonValue = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        if (
            !Array.isArray(fields) || (fields.length < 2 || fields.length > 4) || typeof fields[1] !== 'string' ||
            fields[1].length !== 64 || !GUEST_SECRET.test(fields[1])
        ) {
            return undefined;
        }
        const roomRef = decodeExactGroupRef(fields[0], 'Guest');
        if (fields.length > 2) {
            if (typeof fields[2] !== 'string' || (fields.length === 4 && fields[3] !== 'booking')) {
                return undefined;
            }
            const seatBinding = fields.length === 4 ? 'booking' : 'court';
            const issued = await boundSeatCredential({
                room: roomRef,
                clientId: fields[2],
                secret: fields[1],
                binding: seatBinding
            });
            return issued.accessToken === token
                ? { roomRef, clientId: issued.clientId, sessionId: issued.sessionId, seatBinding }
                : undefined;
        }
        const issued = await toRoomGuestCredential(roomRef, fields[1]);
        return issued.accessToken === token
            ? { roomRef, clientId: issued.clientId, sessionId: issued.sessionId }
            : undefined;
    }
    catch (error) {
        if (error instanceof TypeError || error instanceof SyntaxError) {
            return undefined;
        }
        throw error;
    }
}

async function deriveRoomGuestIdentity(payload: string): Promise<RoomGuestIdentity> {
    const clientId = 'guest-' + await guestDigest('principal', payload);
    return { clientId, sessionId: await roomGuestTransportSessionId(clientId) };
}

/** Session identity is public; opening the session still needs the secret-derived access token. */
export async function roomGuestTransportSessionId(principalId: string): Promise<string> {
    return 'guest-session-' + await guestDigest('session', principalId);
}

async function guestDigest(
    purpose: 'principal' | 'session' | 'court' | 'booking-principal' | 'booking-seat' | 'booking',
    payload: string
): Promise<string> {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode('rallar:guest:v1:' + purpose + ':' + payload)
    );
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
