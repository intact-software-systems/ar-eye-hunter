import {
    describe,
    expect,
    it
} from 'vitest';

import type { RoomGuestRedemption } from '@shared/api/room-guests/resolve-room-guest-redemption.ts';

import {
    decodeWorkshopSeatRecord,
    resolveWorkshopSeatRecord
} from '../../../../apps/dropworks/src/multiplayer/workshop-seat.ts';

const issuedAtEpochMs = 1_000_000;
const access = {
    clientId: 'guest-client',
    sessionId: 'guest-session',
    accessToken: 'token',
    issuedAtEpochMs,
    expiresAtEpochMs: issuedAtEpochMs + 4 * 60 * 60_000
};
const hostSecret = 'c'.repeat(64);
const stored: RoomGuestRedemption = { invitationVerifier: 'a'.repeat(64), guestSecret: 'b'.repeat(64), requestId: 'first' };

describe('Dropworks workshop seat', () => {
    it('restores a host seat, a guest seat and a redemption in flight, and ignores any other record', () => {
        expect(decodeWorkshopSeatRecord(JSON.stringify({ access, invitationSecret: hostSecret })))
            .toEqual({ access, invitationSecret: hostSecret });
        expect(decodeWorkshopSeatRecord(JSON.stringify({ access }))).toEqual({ access, invitationSecret: undefined });
        expect(decodeWorkshopSeatRecord(JSON.stringify(stored))).toEqual(stored);
        expect(decodeWorkshopSeatRecord(null)).toBeUndefined();
        expect(decodeWorkshopSeatRecord('{"access":')).toBeUndefined();
        expect(decodeWorkshopSeatRecord(JSON.stringify({ access: { ...access, accessToken: '' } }))).toBeUndefined();
        expect(decodeWorkshopSeatRecord(JSON.stringify({ access, invitationSecret: 'short' }))).toBeUndefined();
        expect(decodeWorkshopSeatRecord(JSON.stringify({ guestSecret: stored.guestSecret, requestId: 'first' })))
            .toBeUndefined();
    });

    // Another tab can finish redeeming between this tab's first read and its own redemption.
    it('keeps a seat another tab claimed instead of redeeming a second one', () => {
        const seat = { access, invitationSecret: undefined };
        expect(resolveWorkshopSeatRecord(seat, stored)).toBe(seat);
    });

    it('otherwise sends the redemption the shared binding rule picks', () => {
        expect(resolveWorkshopSeatRecord(stored, { ...stored, requestId: 'second' })).toBe(stored);
    });
});
