import { expect, it } from 'vitest';
import { ReturnToPlay } from '../../../../apps/fjordfall/src/controls/return-to-play.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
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
    back.remember(world, car.id, play);
    expect(back.available(home)).toBe(false);
    expect(back.available({ ...world, id: 'away' })).toBe(false);
    expect(back.available(world)).toBe(true);
    const next = new SoloPlay(world);
    back.resume(world, next);
    expect(next.walkingView()).toEqual(before);
    expect(back.available(world)).toBe(false);
});
