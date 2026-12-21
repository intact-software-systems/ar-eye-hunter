import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { moveHome } from '../../../../apps/fjordfall/src/world/collection.ts';
import {
    createObject,
    createWorld,
    replaceObject,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const terrain = {
    ...createTerrain('Blank world', 256, 3),
    edits: Object.fromEntries(
        Array.from({ length: 16 }, (_, x) => Array.from({ length: 16 }, (_, z) => [-1, -2, -3, -4].map((y) => [[x - 8, y, z - 8].join(','), 'Water' as const])))
            .flat(2)
    )
};
const base = { ...createWorld('lake'), terrain };
const fish: WorldObject = {
    ...createObject(base, 'fish', { x: 2, z: 0 }),
    solid: false,
    speed: 3,
    sketch: createTrout(),
    swimDesign: { version: 1, heading: 'Right' },
    swim: { mode: 'Stay nearby', personality: 'Curious', radius: 6, route: [] }
};
const lake = { ...base, objects: [fish] };
it('reopens one swimmer at the exact depth, position and heading reached while steering', () => {
    const play = new SoloPlay(lake);
    const steering = { id: fish.id, mode: 'Become' as const };
    const input = { ...idleInput, move: 1, strafe: .33, lift: -1 };
    let frame = play.advance(.05, input, steering);
    for (let i = 0; i < 6; i++) {
        frame = play.advance(.05, input, steering);
    }
    const pose = frame.poses[0];
    expect(pose.x).not.toBeCloseTo(fish.x);
    const home = play.steeredHome(fish, steering);
    if (!home || typeof home === 'string') {
        throw Error(String(home));
    }
    const kept = replaceObject(lake, home);
    expect(validateWorld(kept)).toEqual([]);
    const reopened = new SoloPlay(kept).advance(0, idleInput);
    expect(reopened.poses).toHaveLength(1);
    expect(reopened.poses[0]).toMatchObject({ id: fish.id, x: pose.x, y: pose.y, z: pose.z });
    expect(Math.cos(reopened.poses[0].yaw - pose.yaw)).toBeCloseTo(1, 8);
    expect(home.swim).toMatchObject(fish.swim!);
});

for (const ability of ['Fly', 'Drive'] as const) {
    it('keeps the chosen position, elevation and heading for ' + ability, () => {
        const bird = setAbility({ ...createObject(base, 'rider', { x: 0, z: 0 }), sketch: createTrout() }, ability, true);
        const world = { ...base, terrain: createTerrain('Blank world', 256, 3), objects: [bird] };
        const play = new SoloPlay(world);
        play.startAtCreation(bird.id);
        const initialYaw = play.advance(0, idleInput).poses[0].yaw;
        const input = { ...idleInput, move: 1, lift: 1, turn: .5 };
        for (let i = 0; i < 20; i++) {
            play.advance(.05, input);
        }
        const pose = play.advance(0, idleInput).poses[0];
        expect(Math.cos(pose.yaw - initialYaw)).not.toBeCloseTo(1);
        expect(pose.x === 0 && pose.z === 0).toBe(false);
        if (ability === 'Fly') {
            expect(pose.y).toBeGreaterThan(0);
        }
        const home = play.steeredHome(bird, undefined);
        if (!home || typeof home === 'string') {
            throw Error(String(home));
        }
        const kept = replaceObject(world, home);
        expect(validateWorld(kept)).toEqual([]);
        const reopened = new SoloPlay(kept).advance(0, idleInput).poses[0];
        expect(reopened).toMatchObject({ id: bird.id, x: pose.x, y: pose.y, z: pose.z });
        expect(Math.cos(reopened.yaw - pose.yaw)).toBeCloseTo(1, 8);
    });
}

it('moves a group with the steered member and preserves relative facing between grid turns', () => {
    const driver = { ...setAbility({ ...fish, swim: undefined, swimDesign: undefined }, 'Drive', true), group: 'flag' };
    const flag = { ...createObject(base, 'flag', { x: 6, z: 0 }), group: 'flag', sketch: createTrout(), turns: 1 };
    const world = { ...base, terrain: createTerrain('Blank world', 256, 3), objects: [flag, driver] };
    const kept = { ...driver, x: 4, z: 4, turns: 0, headingOffset: Math.PI / 6 };
    const moved = moveHome(world, driver, kept);
    if (typeof moved === 'string') {
        throw Error(moved);
    }
    expect(moved.objects[1]).toEqual(kept);
    expect(moved.objects[0].x).toBeCloseTo(4 + Math.sqrt(12));
    expect(moved.objects[0].z).toBeCloseTo(2);
    expect(moved.objects[0]).toMatchObject({ id: 'flag', group: 'flag', turns: 1, headingOffset: Math.PI / 6 });
    expect(validateWorld(moved)).toEqual([]);
});

it('swims to a map point without leaving the permitted area or changing home', () => {
    const play = new SoloPlay(lake);
    const steering = { id: fish.id, mode: 'Become' as const };
    const shore = { x: -5, z: 0 };
    expect(play.swimNear(steering, shore).left).toContain('closer to home');
    expect(play.advance(0, idleInput, steering).poses[0]).toMatchObject({ x: 2, z: 0 });
    expect(play.swimNear(steering, { x: 0, z: 2 }).right).toEqual({ x: 0, z: 2 });
    expect(play.advance(0, idleInput, steering).poses[0]).toMatchObject({ x: 0, z: 2 });
    expect(lake.objects[0]).toMatchObject({ x: 2, z: 0 });
});
