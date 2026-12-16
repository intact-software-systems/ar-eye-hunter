import { expect, it } from 'vitest';

import { setAbility } from '../../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { wholeCreation } from '../../../../../apps/fjordfall/src/parts/animation-track.ts';
import { transportClip } from '../../../../../apps/fjordfall/src/parts/transport/transport-clip.ts';
import { PlayObject } from '../../../../../apps/fjordfall/src/play/play-space.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld, type WorldObject } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const base = createObject(world, 'base', { x: 0, z: 8 });
const hook = { ...wholeCreation(base), id: 'hook', clip: transportClip({ kind: 'Gripper', axis: 'x', distance: 30, rise: 20 }) };
const truck = setAbility({ ...base, parts: [hook] }, 'Drive', true);
const parcel = { ...base, id: 'parcel', name: 'Parcel', scale: .5, z: 8 - new PlayObject(base).box.depth * .75 - .01, cargo: 'Lift' as const };
const act = { ...idleInput, interact: true };
function start(machine: WorldObject, objects: WorldObject[] = [parcel]) {
    const scene = { ...world, objects: [machine, ...objects] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    expect(play.advance(1 / 60, act).occupied).toBe('base');
    return play;
}
it('grips at the contact face, turns with the vehicle and delivers at the new point', () => {
    const play = start(truck);
    expect(play.advance(0, idleInput).prompt).toBe('Grip Parcel');
    const pickup = play.advance(1 / 60, act);
    expect(pickup.prompt).toBe('Deliver Parcel');
    expect(pickup.poses.find((p) => p.id === 'parcel')!.y).toBeCloseTo(2);
    for (let i = 0; i < 45; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1, turn: .5 });
    }
    const moving = play.advance(0, idleInput);
    const load = moving.poses.find((p) => p.id === 'parcel')!;
    const driver = moving.poses.find((p) => p.id === 'base')!;
    expect(driver.z).toBeLessThan(8);
    expect(load.yaw).toBeCloseTo(driver.yaw);
    expect(load.x - driver.x).toBeCloseTo((parcel.z - 8) * Math.sin(driver.yaw));
    const delivery = play.advance(1 / 60, act);
    expect(delivery.poses.find((p) => p.id === 'parcel')!.y).toBeCloseTo(0);
    expect(delivery.prompt).toBe('Exit Creation 1');
    expect(parcel.z).toBeGreaterThan(driver.z);
});

it('leaves an exit action when a second parcel touches the opposite face', () => {
    const other = { ...parcel, id: 'second', z: 16 - parcel.z };
    const play = start(truck, [parcel, other]);
    play.advance(1 / 60, act);
    expect(play.advance(1 / 60, act).prompt).toBe('Exit Creation 1');
    expect(play.advance(1 / 60, act).occupied).toBeUndefined();
});
it('does not grip through a low ceiling', () => {
    const roof = { ...base, id: 'roof', scale: .5, z: parcel.z, height: 1.1 };
    const play = start(truck, [parcel, roof]);
    expect(play.advance(0, idleInput).prompt).toBe('Exit Creation 1');
});

it('stops the vehicle when only the raised parcel would hit a beam', () => {
    const beam = { ...base, id: 'beam', z: 5, height: 2.2 };
    const play = start(truck, [parcel, beam]);
    play.advance(1 / 60, act);
    for (let i = 0; i < 110; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const frame = play.advance(0, idleInput);
    const load = frame.poses.find((p) => p.id === 'parcel')!;
    expect(load.z).toBeGreaterThanOrEqual(beam.z + new PlayObject(base).box.depth * .75 - 1e-8);
    expect(load.z).toBeLessThan(parcel.z);
    expect(frame.prompt).toBe('Deliver Parcel');
});
