import { expect, it } from 'vitest';

import { homeWelcome, welcomePose } from '../../../../apps/fjordfall/src/controls/companions/home-welcome.tsx';
import type { CompanionBond } from '../../../../apps/fjordfall/src/world/companion-choice.ts';

const bond: CompanionBond = {
    world: 'island',
    object: 'bird',
    travelling: true,
    discoveries: ['Shell'],
    house: { roof: 'Gable', paint: 'Berry', left: 'Shell', right: 'Chair' },
    tricks: [{ name: 'Skip', moves: ['Hop', 'Spin'] }, { name: 'Dance', moves: ['Wiggle'] }]
};

it('requires the souvenir on the porch and picks the favourite or most recently taught trick without writing memory', () => {
    expect(homeWelcome({ ...bond, house: undefined })).toBeUndefined();
    expect(homeWelcome({ ...bond, house: { ...bond.house!, left: 'Empty' } })).toBeUndefined();
    expect(homeWelcome(bond)?.trick?.name).toBe('Dance');
    const memory = { ...bond, trickPreference: { favourite: 'Skip', last: 'Dance' } };
    expect(homeWelcome(memory)?.trick?.name).toBe('Skip');
    expect(memory.trickPreference.last).toBe('Dance');
});

it('pairs the explorer with every learned move, then settles both partners', () => {
    const moves = bond.tricks![0].moves;
    const hop = welcomePose(moves, .5, false);
    expect(hop.gesture).toEqual({ name: 'Celebrate', progress: .5 });
    expect(hop.friend.lift).toBeGreaterThan(.4);
    const spin = welcomePose(moves, 1.5, false);
    expect(spin.gesture.name).toBe('Wave');
    expect(spin.friend.yaw).toBeCloseTo(Math.PI);
    const done = welcomePose(moves, 2, false);
    expect(done.finished).toBe(true);
    expect(done.gesture.progress).toBe(1);
    expect(done.friend.lift).toBe(0);
});

it('keeps a single still with reduced motion and waves even before a first lesson', () => {
    const moves = bond.tricks![1].moves;
    const still = welcomePose(moves, 0, true);
    expect(still).toEqual(welcomePose(moves, 5, true));
    expect(still.finished).toBe(true);
    expect(still.friend.roll).not.toBe(0);
    expect(welcomePose([], .5, false).gesture).toEqual({ name: 'Wave', progress: .5 });
});
