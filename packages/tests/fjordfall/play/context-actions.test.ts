import { expect, it } from 'vitest';

import { ReturnToPlay } from '../../../../apps/fjordfall/src/controls/return-to-play.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { drivingPreset } from '../rules/driving-preset.ts';

const home = createWorld('home');
const trout = { ...createObject(home, 'fish', { x: 0, z: 7.6 }), sketch: createTrout() };
const car = { ...trout, id: 'car', rules: drivingPreset };
const world = { ...home, objects: [car] };
it('uses the real prompt target despite duplicate names, then clears it while driving', () => {
    const play = new SoloPlay({ ...home, objects: [{ ...trout, z: 4 }, car] });
    expect(play.advance(.04, idleInput).prompt).toBe('Drive Creation 1');
    expect(play.focus()).toBe('car');
    expect(play.advance(.04, { ...idleInput, interact: true }).occupied).toBe('car');
    expect(play.focus()).toBeUndefined();
});
it('can edit a close inert shape without inventing an interaction or showing a hidden target', () => {
    const play = new SoloPlay({ ...home, objects: [trout] });
    expect(play.advance(.04, idleInput).prompt).toBe('');
    expect(play.focus()).toBe('fish');
    play.advance(.04, { ...idleInput, lookX: Math.PI });
    play.advance(.04, idleInput);
    expect(play.focus()).toBeUndefined();
});
it('does not offer an edit for a distant shape', () => {
    const play = new SoloPlay({ ...home, objects: [{ ...trout, z: 0 }] });
    play.advance(.04, idleInput);
    expect(play.focus()).toBeUndefined();
});
it('returns to the same walking view after editing a non-swimmer, once and only in its world', () => {
    const play = new SoloPlay(world);
    play.advance(.04, { ...idleInput, strafe: 1, lookX: .3, camera: true });
    const before = play.walkingView();
    const back = new ReturnToPlay();
    back.remember({ world, play, creation: car.id });
    expect(back.available(home)).toBe(false);
    expect(back.available({ ...world, id: 'away' })).toBe(false);
    expect(back.available(world)).toBe(true);
    const next = new SoloPlay(world);
    back.resume(world, next);
    expect(next.walkingView()).toEqual(before);
    expect(back.available(world)).toBe(false);
});

it('remembers the avatar without a selected object and points quick building along the walking view', () => {
    const play = new SoloPlay(home);
    play.advance(.04, { ...idleInput, lookX: .6, camera: true });
    const view = play.walkingView()!;
    const back = new ReturnToPlay();
    const spot = back.remember({ world: home, play })!;
    expect(spot.x).toBeCloseTo(view.x - 4 * Math.sin(view.yaw));
    expect(spot.z).toBeCloseTo(view.z - 4 * Math.cos(view.yaw));
    expect(back.available({ ...home, id: 'elsewhere' })).toBe(false);
    expect(back.available(home)).toBe(true);
    const next = new SoloPlay(home);
    back.resume(home, next);
    expect(next.walkingView()).toEqual(view);
    expect(back.available(home)).toBe(false);
});
it('keeps a quick-build preview inside the map when looking beyond its edge', () => {
    const world = { ...home, terrain: createTerrain('Blank world', 256, 715) };
    const play = new SoloPlay(world);
    play.restoreWalk({ x: 126, z: 6, yaw: -Math.PI / 2, pitch: 0, thirdPerson: false });
    expect(play.walkingView()?.x).toBe(126);
    const point = new ReturnToPlay().remember({ world, play })!;
    expect(point.x).toBeLessThan(128);
    expect(point.x).toBeGreaterThanOrEqual(126);
});
it('uses the edge of the cove instead of aiming beyond its buildable area', () => {
    const play = new SoloPlay(home);
    play.restoreWalk({ x: 16, z: 6, yaw: -Math.PI / 2, pitch: 0, thirdPerson: false });
    const point = new ReturnToPlay().remember({ world: home, play })!;
    expect(point.x).toBeLessThan(18);
    expect(point.x).toBeGreaterThanOrEqual(16);
});
