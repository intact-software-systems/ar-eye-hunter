import { issueLaunch, redeemLaunch } from '@shared-server/rallar-system/room-events/launch/exchange.ts';
import { createRoomEvent, projectRoomEvent } from '@shared/api/room-events/room-event.ts';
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

it('opens a court with a player minimum once enough offers are claimed and rechecks on redemption', () => {
    const pair = { ...policy, minimumPlayers: 2 };
    const projection = { nowEpochMs: 2, courtDestinations: [pair] };
    const second = { ...seat, principalId: 'a', partyId: 'a' };
    const withSeats = (...seats: (Omit<typeof seat, 'deadline'> & { deadline: number | null; })[]) => ({
        ...event,
        courts: [{ ...event.courts[0]!, seats }]
    });
    const pending = withSeats(seat, { ...second, deadline: 55 });
    const ready = withSeats(seat, second);
    for (const waiting of [event, pending]) {
        expect(projectRoomEvent(waiting, 'host', projection).courts[0]?.playersNeeded).toBe(1);
        expect(() => issueLaunch({ event: waiting, policy: pair, input, now: 2 })).toThrow();
    }
    expect(projectRoomEvent(base, 'host', projection).courts[0]?.playersNeeded).toBe(2);
    expect(projectRoomEvent(ready, 'host', projection).courts[0]?.playersNeeded).toBe(0);
    for (const destination of [policy, { ...pair, activity: 'other' }, { ...pair, capacity: 3 }]) {
        const view = projectRoomEvent(ready, 'host', { nowEpochMs: 2, courtDestinations: [destination] });
        expect(view.courts[0]).not.toHaveProperty('playersNeeded');
    }
    expect(projectRoomEvent({ ...ready, closed: true }, 'host', projection).courts[0]).not.toHaveProperty('playersNeeded');
    const launched = issueLaunch({ event: ready, policy: pair, input, now: 2 });
    const redemption = { origin: 'https://cards.test', digest: input.digest, sessionId: 'cards-session' };
    expect(() => redeemLaunch({ event: { ...launched, courts: pending.courts }, policy: pair, input: redemption, now: 3 })).toThrow();
    expect(redeemLaunch({ event: launched, policy: pair, input: redemption, now: 3 }).destinations?.[0]?.grants[0]?.sessionId).toBe('cards-session');
    const late = withSeats(seat, second, { ...seat, principalId: 'late', partyId: 'late' });
    const joined = issueLaunch({
        event: { ...late, destinations: launched.destinations },
        policy: pair,
        input: { ...input, principalId: 'late', offer: { ...offer, partyId: 'late' }, digest: 'b'.repeat(64) },
        now: 3
    });
    expect(joined.destinations?.[0]?.grants.map((grant) => grant.principalId)).toEqual(['host', 'late']);
});
