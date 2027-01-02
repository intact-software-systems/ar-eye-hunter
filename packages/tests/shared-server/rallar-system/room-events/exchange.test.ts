import { issueLaunch, redeemLaunch } from '@shared-server/rallar-system/room-events/launch/exchange.ts';
import { createRoomEvent, projectRoomEvent } from '@shared/api/room-events/room-event.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';
import { expect, it } from 'vitest';
const lobby = { applicationId: 'table', workspaceId: 'default', groupId: 'night' };
const policy: CourtDestinationPolicy = {
    activity: 'hearts',
    destination: { applicationId: 'cards', workspaceId: 'default' },
    capacity: 4,
    protocol: 'hearts.v1',
    result: { from: 'room-save', authority: 'cards', namespace: 'cards', storeName: 'hearts' },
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
        expect(() => issueLaunch({ event, policy, input: { ...input, offer: { ...offer, ...mismatch } }, now: 2 })).toThrow();
    }
    expect(() => issueLaunch({ event: { ...event, courts: [{ ...event.courts[0]!, seats: [{ ...seat, deadline: 33 }] }] }, policy, input, now: 2 })).toThrow();
    expect(() => issueLaunch({ event, policy, input: { ...input, origin: 'https://wrong.test' }, now: 2 })).toThrow();
    const launched = issueLaunch({ event, policy, input, now: 2 });
    const redemption = { origin: 'https://cards.test', digest: input.digest, sessionId: 'cards-session' };
    expect(() => redeemLaunch({ event: launched, policy, input: { ...redemption, origin: input.origin }, now: 3 })).toThrow();
    expect(() => redeemLaunch({ event: launched, policy, input: redemption, now: 100000 })).toThrow();
    const redeemed = redeemLaunch({ event: launched, policy, input: redemption, now: 3 });
    expect(redeemed.destinations?.[0]?.grants[0]?.clientId).not.toBe('host');
    expect(redeemLaunch({ event: redeemed, policy, input: redemption, now: 4 })).toBe(redeemed);
    expect(() => redeemLaunch({ event: redeemed, policy, input: { ...redemption, sessionId: 'replay' }, now: 4 })).toThrow();
});

it('opens each claimed seat on its own where a result may hold fewer players than seats', () => {
    const small = { ...policy, minimumPlayers: 2 };
    const launched = issueLaunch({ event, policy: small, input, now: 2 });
    expect(launched.destinations?.[0]?.destination.minimumPlayers).toBe(2);
    expect(issueLaunch({ event, policy, input, now: 2 }).destinations?.[0]?.destination).not.toHaveProperty('minimumPlayers');
    const redemption = { origin: 'https://cards.test', digest: input.digest, sessionId: 'cards-session' };
    const redeemed = redeemLaunch({ event: launched, policy: small, input: redemption, now: 3 });
    expect(redeemed.destinations?.[0]?.grants[0]?.sessionId).toBe('cards-session');
    expect(projectRoomEvent(redeemed, 'host', 3).courts).toEqual([
        { groupId: 'court', activity: 'hearts', capacity: 4, occurrence: 1, availableSeats: 3 }
    ]);
});
