import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    resolveALFrozenRecipientsOutsideAudience,
    toALMissingRecipientsMessage
} from '@shared/al-contracts/al-frozen-multicast-audience.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };

const UNFROZEN: ALMessage = newALMulticastMessage({
    createdAtEpochMs: Date.now(),
    senderId: 'origin',
    route: newALRoute('room.granted-feed', 'room-1', 'feed-1'),
    groupRef: ROOM,
    typeId: 'room.granted-feed.v1',
    resource: { text: 'feed' }
});

/** The origin froze itself, `subscribed` and `unsubscribed` in, as a handed-over RTC leg carries its audience. */
const FROZEN: ALMessage = {
    ...UNFROZEN,
    targets: {
        mode: 'multicast',
        groupRef: ROOM,
        recipientPeerIds: ['origin', 'subscribed', 'unsubscribed'],
        snapshotVersion: 4,
        granted: true
    }
};

describe('the frozen recipients a route left out of the audience it admitted (B6)', () => {
    it('names each frozen recipient but the origin that the admitted audience does not hold, in frozen order', () => {
        expect(resolveALFrozenRecipientsOutsideAudience(FROZEN, ['origin', 'subscribed'])).toEqual(['unsubscribed']);
        expect(resolveALFrozenRecipientsOutsideAudience(FROZEN, [])).toEqual(['subscribed', 'unsubscribed']);
    });

    it('names nobody when the admitted audience holds every frozen recipient', () => {
        expect(resolveALFrozenRecipientsOutsideAudience(FROZEN, ['subscribed', 'unsubscribed'])).toEqual([]);
    });

    it('names nobody for a message whose origin froze no audience: its route decided its audience alone', () => {
        expect(resolveALFrozenRecipientsOutsideAudience(UNFROZEN, [])).toEqual([]);
    });
});

describe('the copy of a frozen message for its missing recipients', () => {
    const SIGNED: ALMessage = {
        ...UNFROZEN,
        targets: { mode: 'multicast', groupRef: ROOM, rosterVersion: 2, recipientPeerIds: ['b', 'c', 'd'], snapshotVersion: 4 },
        proof: { alg: 'ES256', keyId: 'key', signature: 'signature' }
    };

    it('names whom nobody confirmed, in frozen order, and drops the proof that signed the whole audience', () => {
        const { proof: _proof, ...unsigned } = SIGNED;
        expect(toALMissingRecipientsMessage(SIGNED, ['c'])).toEqual({
            ...unsigned,
            targets: { mode: 'multicast', groupRef: ROOM, rosterVersion: 2, recipientPeerIds: ['b', 'd'], snapshotVersion: 4 }
        });
    });

    it.each([
        ['nobody confirmed', SIGNED, []],
        ['everybody confirmed', SIGNED, ['b', 'c', 'd']],
        ['an ordered message', { ...SIGNED, ordering: { orderingKey: 'track', seq: 3 } }, ['c']],
        ['a granted publication', FROZEN, ['subscribed']],
        ['a message no carrier froze', UNFROZEN, ['b']]
    ])('keeps the whole message for %s', (_case, message, confirmed) => {
        expect(toALMissingRecipientsMessage(message, confirmed)).toBe(message);
    });
});
