import {
    describe,
    expect,
    it
} from 'vitest';

import {
    decodeWorkshopSeatRecord,
    resolveWorkshopSeatRecord
} from '../../../../apps/dropworks/src/multiplayer/workshop-seat.ts';
import type { WorkshopSeatRedemption } from '../../../../apps/dropworks/src/multiplayer/workshop-seat.ts';

const issuedAtEpochMs = 1_000_000;
const access = {
    clientId: 'guest-client',
    sessionId: 'guest-session',
    accessToken: 'token',
    issuedAtEpochMs,
    expiresAtEpochMs: issuedAtEpochMs + 4 * 60 * 60_000
};
const hostSecret = 'c'.repeat(64);
const stored: WorkshopSeatRedemption = { invitationVerifier: 'a'.repeat(64), guestSecret: 'b'.repeat(64), requestId: 'first' };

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

    // B7: the server keeps a request id's first body, so a retry with another invitation needs a new request id.
    it('retries a stored redemption only with the invitation it was made for', () => {
        const sameInvitation = { ...stored, guestSecret: 'd'.repeat(64), requestId: 'second' };
        const otherInvitation = { ...sameInvitation, invitationVerifier: 'e'.repeat(64) };
        expect(resolveWorkshopSeatRecord(stored, sameInvitation)).toEqual(stored);
        expect(resolveWorkshopSeatRecord(stored, otherInvitation))
            .toEqual({ invitationVerifier: 'e'.repeat(64), guestSecret: stored.guestSecret, requestId: 'second' });
        expect(resolveWorkshopSeatRecord(undefined, otherInvitation)).toEqual(otherInvitation);
    });

    // Another tab can finish redeeming between this tab's first read and its own redemption.
    it('keeps a seat another tab claimed instead of redeeming a second one', () => {
        const seat = { access, invitationSecret: undefined };
        expect(resolveWorkshopSeatRecord(seat, stored)).toBe(seat);
    });
});
