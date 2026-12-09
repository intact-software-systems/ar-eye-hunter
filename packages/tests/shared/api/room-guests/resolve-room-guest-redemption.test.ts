import {
    describe,
    expect,
    it
} from 'vitest';

import { resolveRoomGuestRedemption } from '@shared/api/room-guests/resolve-room-guest-redemption.ts';
import type { RoomGuestRedemption } from '@shared/api/room-guests/resolve-room-guest-redemption.ts';

const stored: RoomGuestRedemption = { invitationVerifier: 'a'.repeat(64), guestSecret: 'b'.repeat(64), requestId: 'first' };
const sameInvitation: RoomGuestRedemption = { ...stored, guestSecret: 'd'.repeat(64), requestId: 'second' };
const otherInvitation: RoomGuestRedemption = { ...sameInvitation, invitationVerifier: 'e'.repeat(64) };

describe('room guest redemption binding', () => {
    // The server keeps a request id's first body, so a retry with another invitation needs a new request id.
    it('retries a stored redemption only with the invitation it was made for', () => {
        expect(resolveRoomGuestRedemption(stored, sameInvitation)).toBe(stored);
        expect(resolveRoomGuestRedemption(stored, otherInvitation))
            .toEqual({ invitationVerifier: 'e'.repeat(64), guestSecret: stored.guestSecret, requestId: 'second' });
    });

    it('sends the new redemption when none is stored', () => {
        expect(resolveRoomGuestRedemption(undefined, otherInvitation)).toBe(otherInvitation);
    });

    it('keeps the fields an app stores beside a redemption: the stored ones on a retry, the new ones otherwise', () => {
        const previous = { ...stored, nickname: 'Bea' };
        expect(resolveRoomGuestRedemption(previous, { ...sameInvitation, nickname: 'Bo' })).toBe(previous);
        expect(resolveRoomGuestRedemption(previous, { ...otherInvitation, nickname: 'Bo' }))
            .toEqual({ ...otherInvitation, guestSecret: stored.guestSecret, nickname: 'Bo' });
    });
});
