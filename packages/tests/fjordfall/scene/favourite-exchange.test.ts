import { expect, it } from 'vitest';

import {
    meetingFocus,
    meetingTicks,
    reactionAtTick
} from '../../../../apps/fjordfall/src/scene/companions/companion-reaction.ts';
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
    expect(reactionAtTick(meeting, 'visitor', { tick: 55 })?.lift).toBeGreaterThan(0);
    expect(reactionAtTick(meeting, 'visitor', { tick: 145 })?.turn).toBeCloseTo(Math.PI);
    expect(reactionAtTick(meeting, '1', { tick: 145 })).toBeUndefined();
    expect(reactionAtTick(meeting, 'visitor', { tick: 245 })).toBeUndefined();
    expect(reactionAtTick(meeting, '1', { tick: 245 })).toBeDefined();
    expect(reactionAtTick(meeting, '1', { tick: 10 + meetingTicks })).toBeUndefined();
});

it('prepares a hop before leaving the ground and lands with weight before the answer', () => {
    const gesture = { id: 'pot', start: 10, reaction: 'Look' as const, exchange: { resident: false, trick: { name: 'Lift', moves: ['Hop' as const] } } };
    const at = (time: number, weight: number) => reactionAtTick(gesture, 'pot', { tick: 10 + time, weight })!;
    expect(at(12, 1).lift).toBe(0);
    expect(at(12, 1).nod).toBeGreaterThan(0);
    expect(at(90, 2.4).lift).toBeLessThan(at(90, .8).lift);
    expect(at(160, 2.4).lift).toBe(0);
    expect(at(160, 2.4).nod).toBeGreaterThan(at(160, .8).nod);
    expect(at(179, 1).nod).toBe(0);
});

it('shares a glance at a confirmed drawing before turning back to the other performer', () => {
    const meeting = {
        id: 'bird',
        start: 100,
        reaction: 'Look' as const,
        answer: { id: 'pot', reaction: 'Peek' as const, together: 'Bounce' as const },
        focus: 'stage'
    };
    expect(meetingFocus(meeting, 'bird', 101)).toBe('stage');
    expect(meetingFocus(meeting, 'pot', 101)).toBe('stage');
    expect(meetingFocus(meeting, 'bird', 210)).toBe('pot');
    expect(meetingFocus(meeting, 'pot', 210)).toBe('bird');
    expect(meetingFocus(meeting, 'other', 101)).toBeUndefined();
});

it('gives a shy neighbour a view of a porch dance while others join the steps', () => {
    const meeting = {
        id: 'visitor',
        start: 0,
        reaction: 'Look' as const,
        answer: { id: 'host', reaction: 'Peek' as const, together: 'Bounce' as const },
        exchange: { resident: true, duet: true, trick: guest.tricks![0] },
        neighbours: [{ id: 'mouse', watching: true }, { id: 'fox', watching: false }]
    };
    expect(meetingFocus(meeting, 'mouse', 45)).toBe('host');
    expect(reactionAtTick(meeting, 'mouse', { tick: 45 })).toBeUndefined();
    expect(reactionAtTick(meeting, 'fox', { tick: 45 })?.lift).toBeGreaterThan(0);
    expect(reactionAtTick(meeting, 'fox', { tick: meetingTicks })).toBeUndefined();
});
