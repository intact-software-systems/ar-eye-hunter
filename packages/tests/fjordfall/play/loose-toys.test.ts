import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { millTrail } from '../../../../apps/fjordfall/src/home/trails/mill-trail.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('toys');
const ball = setAbility(
    { ...createObject(world, 'ball', { x: 0, z: 8 }), name: 'Bean', sketch: extrude([' 66 ', '6666', '6666', ' 66 '], 4), scale: 2 },
    'Pick up',
    true
);
const interact = { ...idleInput, interact: true };
const dt = 1 / 60;

it('carries the mill bucket below the eye line only in first person', () => {
    const play = new SoloPlay(millTrail('mill', undefined, false));
    const airborne = play.advance(dt, interact);
    expect(airborne.prompt).toBe('');
    expect(play.focus()).toBeUndefined();
    expect(airborne.landing).toBeUndefined();
    expect(airborne.hand).toBeUndefined();
    expect(play.loose.control).toBeUndefined();
    for (let i = 0; i < 180; i++) {
        if (play.advance(dt, { ...idleInput, move: 1 }).prompt.includes('Drop')) {
            break;
        }
    }
    const frame = play.advance(dt, idleInput);
    expect(frame.prompt).toContain('Drop');
    expect(frame.hand?.id).toBe('invention');
    expect(frame.poses.find((p) => p.id === 'invention')?.y).toBe(1);
    expect(play.advance(dt, { ...idleInput, camera: true }).hand).toBeUndefined();
});

function pick() {
    const play = new SoloPlay({ ...world, objects: [ball] });
    play.advance(dt, interact);
    const frame = play.advance(dt, idleInput);
    expect(frame.prompt).toContain('Drop');
    return play;
}

it.each(['Roll', 'Toss'] as const)('previews %s, moves to the marked spot and can undo the release', (mode) => {
    const play = pick();
    play.loose.choose(mode);
    const preview = play.advance(dt, idleInput).landing!;
    expect(preview.z).toBeLessThan(7);
    play.loose.release();
    const airborne = play.advance(dt, interact);
    expect(airborne.prompt).toBe('');
    expect(play.focus()).toBeUndefined();
    expect(airborne.landing).toBeUndefined();
    expect(airborne.hand).toBeUndefined();
    expect(play.loose.control).toBeUndefined();
    for (let i = 0; i < 18; i++) {
        play.advance(dt, idleInput);
    }
    const moving = play.advance(dt, idleInput).poses[0];
    if (mode === 'Toss') {
        expect(moving.y).toBeGreaterThan(1.3);
    }
    else {
        expect(moving.y).toBeLessThan(.05);
    }
    for (let i = 0; i < 70; i++) {
        play.advance(dt, idleInput);
    }
    const landed = play.advance(dt, idleInput);
    expect(landed.poses[0].z).toBeCloseTo(preview.z);
    expect(landed.poses[0].y).toBeCloseTo(0);
    play.loose.undo();
    expect(play.advance(dt, idleInput).prompt).toContain('Drop');
});

it.each([4, 6])('stacks on a toy %i blocks high, then tumbles and restores it', (rows) => {
    const base = { ...ball, id: 'base', name: 'Base', z: 7.25, sketch: extrude(Array(rows).fill('666666'), 5) };
    const play = new SoloPlay({ ...world, objects: [ball, base] });
    play.advance(dt, { ...idleInput, lookY: .45 });
    expect(play.advance(dt, interact).prompt).toEqual('Drop Bean');
    const landing = play.advance(dt, idleInput).landing!;
    expect(landing.bottom).toBeGreaterThan(0);
    play.loose.release();
    for (let i = 0; i < 20; i++) {
        play.advance(dt, idleInput);
    }
    const tower = play.advance(dt, idleInput);
    expect(tower.poses[0].y).toBeCloseTo(landing.bottom);
    expect(tower.poses[0].z).toBeCloseTo(base.z);
    expect(play.advance(dt, interact).prompt).toBe('Drop Base');
    const fall = play.advance(dt, idleInput);
    expect(fall.poses[0].y).toBeGreaterThan(0);
    expect(fall.poses[0].y).toBeLessThan(landing.bottom);
    for (let i = 0; i < 60; i++) {
        play.advance(dt, idleInput);
    }
    expect(play.advance(dt, idleInput).poses[0].y).toBe(0);
    play.loose.control!.restore!();

    const restored = play.advance(dt, idleInput);
    expect(restored.poses).toEqual(tower.poses);
});

it('keeps a toy in hand when the marked landing is blocked', () => {
    const wall = { ...ball, id: 'wall', name: 'Wall', z: 7.5, abilities: undefined };
    const play = new SoloPlay({ ...world, objects: [ball, wall] });
    play.advance(dt, interact);
    expect(play.advance(dt, idleInput).landing).toBeUndefined();
    play.loose.release();
    expect(play.advance(dt, idleInput).prompt).toContain('Drop');
});
