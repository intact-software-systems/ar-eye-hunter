import { expect, it } from 'vitest';

import {
    companionEncounter,
    companionReaction,
    meetingTicks,
    reactionAtTick
} from '../../../../apps/fjordfall/src/scene/companions/companion-reaction.ts';

it('lets a companion recognise home, a neighbour and a new adventure', () => {
    expect(companionReaction('Brave', 'Home')).toBe('Proud');
    expect(companionReaction('Brave', 'Resident')).toBe('Look');
    expect(companionReaction('Shy', 'Adventure')).toBe('Peek');
    expect(companionReaction('Curious', 'Adventure')).toBe('Look');
    expect(companionReaction('Playful', 'Adventure')).toBe('Bounce');
    expect(companionReaction('Brave', 'Adventure')).toBe('Proud');
});

it('ends a gesture on the simulation clock and leaves other drawings alone', () => {
    const gesture = { id: 'friend', start: 100, reaction: 'Bounce' } as const;
    expect(reactionAtTick(gesture, 'other', { tick: 130 })).toBeUndefined();
    expect(reactionAtTick(gesture, 'friend', { tick: 99 })).toBeUndefined();
    expect(reactionAtTick(gesture, 'friend', { tick: 130 })?.lift).toBeGreaterThan(0);
    expect(reactionAtTick(gesture, 'friend', { tick: 220 })).toBeUndefined();
});

it('describes where the companion actually is, even if a neighbour is close', () => {
    const visit = { travelling: true, present: true, waiting: false, adventure: true, resident: true, here: false };
    expect(companionEncounter(visit)).toBe('Adventure');
    expect(companionEncounter({ ...visit, travelling: false })).toBe('Home');
    expect(companionEncounter({ ...visit, present: false })).toBe('NoSpace');
    expect(companionEncounter({ ...visit, present: false, waiting: true })).toBe('Waiting');
    expect(companionEncounter({ ...visit, adventure: false })).toBe('Resident');
});

it('lets one friend offer a hop and a shy friend answer a moment later, then repeat their shared greeting', () => {
    const gesture = {
        id: 'guest',
        start: 100,
        reaction: 'Bounce',
        answer: { id: 'local', reaction: 'Peek', together: 'Proud' }
    } as const;
    expect(reactionAtTick(gesture, 'guest', { tick: 130 })?.lift).toBeGreaterThan(0);
    expect(reactionAtTick(gesture, 'local', { tick: 130 })).toBeUndefined();
    expect(reactionAtTick(gesture, 'local', { tick: 190 })?.tilt).toBeGreaterThan(0);
    expect(reactionAtTick(gesture, 'guest', { tick: 310 })?.nod).toBeLessThan(0);
    expect(reactionAtTick(gesture, 'local', { tick: 310 })).toEqual(reactionAtTick(gesture, 'guest', { tick: 310 }));
    expect(reactionAtTick(gesture, 'other', { tick: 310 })).toBeUndefined();
    const end = gesture.start + meetingTicks;
    expect(end).toBe(400);
    for (const id of ['guest', 'local']) {
        expect(reactionAtTick(gesture, id, { tick: end - 1 })).toBeDefined();
        expect(reactionAtTick(gesture, id, { tick: end })).toBeUndefined();
    }
});
