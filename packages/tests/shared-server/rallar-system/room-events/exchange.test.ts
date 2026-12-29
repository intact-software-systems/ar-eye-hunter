import { issueLaunch, redeemLaunch } from '@shared-server/rallar-system/room-events/launch/exchange.ts';
import { createRoomEvent } from '@shared/api/room-events/room-event.ts';
import { expect, it } from 'vitest';
const lobby = { applicationId: 'table', workspaceId: 'default', groupId: 'night' };
const policy = {
    activity: 'hearts',
    destination: { applicationId: 'cards', workspaceId: 'default' },
    capacity: 4,
    protocol: 'hearts.v1',
    authority: 'cards',
    namespace: 'cards',
    storeName: 'hearts',
    launchUrl: 'https://cards.test/',
    returnUrl: 'https://table.test/'
};
const base = createRoomEvent({
    lobby,
    organizerId: 'host',
    guestHosted: true,
    nowEpochMs: 1,
    command: { action: 'create', closesAt: 200000, courts: [{ groupId: 'court', capacity: 4, activity: 'hearts' }] }
});
const seat = { principalId: 'host', partyId: 'party', deadline: null, offerRevision: 2 };
const event = { ...base, courts: [{ ...base.courts[0]!, seats: [seat] }] };
const offer = { groupId: 'court', occurrence: 1, partyId: 'party', deadline: null, offerRevision: 2 };
const input = { principalId: 'host', sessionId: 'session', offer, digest: 'a'.repeat(64), origin: 'https://table.test' };
it('requires explicit, exact acceptance and the registered origins for both ends', () => {
    for (const mismatch of [{ partyId: 'other' }, { occurrence: 2 }, { groupId: 'other' }, { offerRevision: 3 }]) {
        expect(() => issueLaunch(event, policy, { ...input, offer: { ...offer, ...mismatch } }, 2)).toThrow();
    }
    expect(() => issueLaunch({ ...event, courts: [{ ...event.courts[0]!, seats: [{ ...seat, deadline: 33 }] }] }, policy, input, 2)).toThrow();
    expect(() => issueLaunch(event, policy, { ...input, origin: 'https://wrong.test' }, 2)).toThrow();
    const launched = issueLaunch(event, policy, input, 2);
    const redemption = { origin: 'https://cards.test', digest: input.digest, sessionId: 'cards-session' };
    expect(() => redeemLaunch(launched, policy, { ...redemption, origin: input.origin }, 3)).toThrow();
    expect(() => redeemLaunch(launched, policy, redemption, 100000)).toThrow();
    const redeemed = redeemLaunch(launched, policy, redemption, 3);
    expect(redeemed.destinations?.[0]?.grants[0]?.clientId).not.toBe('host');
    expect(redeemLaunch(redeemed, policy, redemption, 4)).toBe(redeemed);
    expect(() => redeemLaunch(redeemed, policy, { ...redemption, sessionId: 'replay' }, 4)).toThrow();
});
