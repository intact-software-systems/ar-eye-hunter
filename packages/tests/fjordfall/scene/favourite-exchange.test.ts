import { expect, it } from 'vitest';

import { meetingTicks, reactionAtTick } from '../../../../apps/fjordfall/src/scene/companion-reaction.ts';
import type { CompanionBond } from '../../../../apps/fjordfall/src/world/companion-choice.ts';
import { favouriteExchange } from '../../../../apps/fjordfall/src/world/trick-preference.ts';

const guest: CompanionBond = {
    world: 'lake',
    object: '1',
    travelling: true,
    tricks: [{ name: 'Jump', moves: ['Hop', 'Spin'] }],
    trickPreference: { last: 'Jump', favourite: 'Jump' }
};
const home: CompanionBond = { world: 'mountain', object: '1', travelling: false, personality: 'Shy' };
it('requires a prior introduction and a lesson that is still a favourite', () => {
    expect(favouriteExchange(guest, home)).toBeUndefined();
    const known = { ...guest, met: ['mountain:1'] };
    expect(favouriteExchange(known, home)?.trick.name).toBe('Jump');
    expect(favouriteExchange({ ...known, trickPreference: undefined }, home)).toBeUndefined();
    expect(favouriteExchange({ ...known, tricks: [] }, home)).toBeUndefined();
});
it('plays the actual moves in order, then gives the resident a turn', () => {
    const meeting = {
        start: 10,
        id: 'visitor',
        reaction: 'Look' as const,
        answer: { id: '1', reaction: 'Peek' as const, together: 'Bounce' as const },
        exchange: { resident: false, trick: guest.tricks![0] }
    };
    expect(reactionAtTick(meeting, 'visitor', 55)?.lift).toBeGreaterThan(0);
    expect(reactionAtTick(meeting, 'visitor', 145)?.turn).toBeCloseTo(Math.PI);
    expect(reactionAtTick(meeting, '1', 145)).toBeUndefined();
    expect(reactionAtTick(meeting, 'visitor', 245)).toBeUndefined();
    expect(reactionAtTick(meeting, '1', 245)).toBeDefined();
    expect(reactionAtTick(meeting, '1', 10 + meetingTicks)).toBeUndefined();
});

it('prepares a hop before leaving the ground and lands with weight before the answer', () => {
    const gesture = { id: 'pot', start: 10, reaction: 'Look' as const, exchange: { resident: false, trick: { name: 'Lift', moves: ['Hop' as const] } } };
    const at = (time: number, weight: number) => reactionAtTick(gesture, 'pot', 10 + time, false, weight)!;
    expect(at(12, 1).lift).toBe(0);
    expect(at(12, 1).nod).toBeGreaterThan(0);
    expect(at(90, 2.4).lift).toBeLessThan(at(90, .8).lift);
    expect(at(160, 2.4).lift).toBe(0);
    expect(at(160, 2.4).nod).toBeGreaterThan(at(160, .8).nod);
    expect(at(179, 1).nod).toBe(0);
});
