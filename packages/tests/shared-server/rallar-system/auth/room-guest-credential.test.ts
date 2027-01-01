import {
    readRoomGuestCredential,
    ROOM_GUEST_TOKEN_PREFIX,
    toRoomGuestCredential
} from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { decodeBase64Url, toBase64Url } from '@shared/encoding/base64url.ts';
import { describe, expect, it } from 'vitest';

const room = { applicationId: 'town', workspaceId: 'dev', groupId: 'square' };
const secret = 'c1'.repeat(32);

describe('room guest credentials', () => {
    it('recovers a stable scoped identity on reload and separates same-named rooms', async () => {
        const first = await toRoomGuestCredential(room, secret);
        const otherRoom = await toRoomGuestCredential({ ...room, workspaceId: 'stage' }, secret);
        const anotherGuest = await toRoomGuestCredential(room, 'da'.repeat(32));
        expect(first).toEqual(await toRoomGuestCredential(room, secret));
        expect(first.clientId).not.toBe(otherRoom.clientId);
        expect(first.sessionId).not.toBe(otherRoom.sessionId);
        expect(first.clientId).not.toBe(anotherGuest.clientId);
        expect(first.sessionId).not.toBe(first.clientId);
        expect(await readRoomGuestCredential(first.accessToken)).toEqual({
            roomRef: room,
            clientId: first.clientId,
            sessionId: first.sessionId
        });
    });

    it('rejects invalid guest entropy and unrelated or malformed credentials', async () => {
        await expect(toRoomGuestCredential(room, 'x'.repeat(64))).rejects.toThrow();
        for (const token of ['', 'account-token', 'guest.v1.%%%%', 'guest.v1.e30']) {
            expect(await readRoomGuestCredential(token)).toBeUndefined();
        }
    });
});

it('keeps a booking identity across rooms and binds each transport bearer to its own seat without revealing the booking proof', async () => {
    const { toBookingGuestCredential } = await import('@shared-server/rallar-system/auth/credentials/room-guest-credential.ts');
    const { resolveRoomGuestSeat } = await import('@shared/api/room-guests/room-guest-seat.ts');
    const { createGroupSnapshot } = await import('../group-state/snapshot/group-state-snapshot-test-fixtures.ts');
    const initial = createGroupSnapshot(1, ['player']);
    const ref = { applicationId: initial.group.applicationId, workspaceId: initial.group.workspaceId, groupId: initial.group.groupId };
    const other = { ...ref, groupId: 'other' };
    const [a, b, foreign, replacement] = await Promise.all([
        toBookingGuestCredential(ref, secret),
        toBookingGuestCredential(other, secret),
        toBookingGuestCredential({ ...ref, applicationId: 'different' }, secret),
        toBookingGuestCredential(ref, 'd5'.repeat(32))
    ]);
    expect(a.clientId).toBe(b.clientId);
    expect(a.clientId).not.toBe(foreign.clientId);
    expect(a.clientId).not.toBe(replacement.clientId);
    expect(a.sessionId).not.toBe(b.sessionId);
    const decoded = await readRoomGuestCredential(a.accessToken);
    if (!decoded) {
        throw new Error('Booking admission did not produce a valid credential');
    }
    const token = Buffer.from(a.accessToken.split('.').at(-1)!, 'base64url').toString('utf8');
    expect(token.includes(secret)).toBe(false);
    const member = { ...initial.members.find((m) => m.role === 'member')!, principalId: a.clientId };
    const lease = { admittedAtEpochMs: 0, expiresAtEpochMs: 14_400_000 };
    expect(resolveRoomGuestSeat(decoded, { ...initial, members: [{ ...member, guestLease: { ...lease, bookingSessionId: a.sessionId } }] }, 200)).toBe('room');
    expect(resolveRoomGuestSeat(decoded, { ...initial, members: [{ ...member, guestLease: { ...lease, bookingSessionId: b.sessionId } }] }, 200)).toBe(
        'expired'
    );
    expect(resolveRoomGuestSeat(decoded, { ...initial, members: [{ ...member, guestLease: lease }] }, 200)).toBe('expired');
});

describe('a guest credential issued earlier', () => {
    const roomRef = { applicationId: 'Relic', workspaceId: 'Hall', groupId: 'Court-1' };

    it.each([
        {
            form: 'room',
            accessToken: 'guest.v1.W3siYXBwbGljYXRpb25JZCI6IlJlbGljIiwid29ya3NwYWNlSWQiOiJIYWxsIiwiZ3JvdXBJZCI6IkNvd' +
                'XJ0LTEifSwiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmF' +
                'iYWJhYiJd',
            clientId: 'guest-47452c31680cdf6f946f269b8beac89dedd16acd66d670e405dd1583a1a5efc8',
            sessionId: 'guest-session-d4ee766a83ccb53abb12d43e962ea959c7407f848a84056f4ed98370a8ddbee4'
        },
        {
            form: 'court',
            accessToken: 'guest.v1.W3siYXBwbGljYXRpb25JZCI6IlJlbGljIiwid29ya3NwYWNlSWQiOiJIYWxsIiwiZ3JvdXBJZCI6IkNvd' +
                'XJ0LTEifSwiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmF' +
                'iYWJhYiIsImd1ZXN0LTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExM' +
                'TExMTExMTExMTEiXQ',
            clientId: 'guest-1111111111111111111111111111111111111111111111111111111111111111',
            sessionId: 'guest-session-4fa1d4a61b1cc1c21fe3c0e40039c5648278360ff11a69ebac702767844dbcf7'
        },
        {
            form: 'booking',
            accessToken: 'guest.v1.W3siYXBwbGljYXRpb25JZCI6IlJlbGljIiwid29ya3NwYWNlSWQiOiJIYWxsIiwiZ3JvdXBJZCI6IkNvd' +
                'XJ0LTEifSwiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmF' +
                'iYWJhYiIsImd1ZXN0LTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExM' +
                'TExMTExMTExMTEiLCJib29raW5nIl0',
            clientId: 'guest-1111111111111111111111111111111111111111111111111111111111111111',
            sessionId: 'guest-session-8a6d1a9cf1dc810e9da076bed484469e8cb280ed978c21bc44be6fef52ad7a11'
        }
    ])('names its guest, and only in that text: $form', async ({ accessToken, clientId, sessionId }) => {
        expect(await readRoomGuestCredential(accessToken)).toMatchObject({ roomRef, clientId, sessionId });

        const payload = decodeBase64Url(accessToken.slice(ROOM_GUEST_TOKEN_PREFIX.length)).right!;
        const written = ROOM_GUEST_TOKEN_PREFIX + toBase64Url(new Uint8Array([...payload, 0x20]));
        expect(await readRoomGuestCredential(written)).toBeUndefined();
    });
});
