import { expect, it } from 'vitest';

import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { computeVolume } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { wholeCreation } from '../../../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { transportClip } from '../../../../../apps/fjordfall/src/parts/transport/transport-clip.ts';
import { moveTransports } from '../../../../../apps/fjordfall/src/play/physics/move-transports.ts';
import { PlayObject } from '../../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const machine = createObject(world, 'machine', { x: 0, z: 5 });
const clip = transportClip({ kind: 'Gripper', axis: 'x', distance: 60, rise: 20 });
const arm = { ...wholeCreation(machine), id: 'hook', ability: 'Automatic' as const, clip };
const crane = { ...machine, parts: [arm] };
const parcel = { ...machine, id: 'parcel', scale: .5, height: new PlayObject(machine).deck, cargo: 'Lift' as const };
function run(objects: WorldObject[], ticks: number, hz = 60) {
    const play = new SoloPlay({ ...world, objects });
    for (let frame = 0; frame < ticks * hz / 60; frame++) {
        play.advance(1 / hz, idleInput);
    }
    return play.advance(0, idleInput).poses.find((p) => p.id === 'parcel')!;
}
it('grips at rest, lifts, crosses, lowers and leaves the load behind on return', () => {
    const objects = [crane, parcel];
    expect(validateWorld({ ...world, objects })).toEqual([]);
    expect(run(objects, 60).y).toBeCloseTo(parcel.height + 2);
    expect(run(objects, 90, 30).x).toBeCloseTo(3);
    expect(run(objects, 90, 144).x).toBeCloseTo(3);
    expect(run(objects, 230)).toMatchObject({ x: 6, y: 0 });
    expect(parcel.x).toBe(0);
});
it('requires explicit cargo, visible contact and a valid motion', () => {
    expect(run([crane, { ...parcel, cargo: 'Push' }], 120).x).toBe(0);
    expect(run([crane, { ...parcel, height: parcel.height + .5 }], 120).x).toBe(0);
    const invalid = { ...arm, clip: { ...clip, reverse: true } };
    expect(validateWorld({ ...world, objects: [{ ...crane, parts: [invalid] }] })).not.toEqual([]);
});

it('uses the selected part and the local axis of a turned, scaled machine', () => {
    const named = { ...arm, whole: undefined, blocks: [arm.pivot] };
    const rotated = { ...crane, turns: 1 as const, scale: .5 };
    const load = { ...parcel, height: parcel.height / 2 };
    expect(run([{ ...rotated, parts: [named] }, load], 90).y).toBe(load.height);
    const side = { ...parcel, x: new PlayObject(rotated).box.depth / 2 + new PlayObject(parcel).box.width / 2, height: 0 };
    expect(run([rotated, side], 90).z).toBeCloseTo(3.5);
    expect(run([rotated, side], 180).y).toBeCloseTo(0);
});

it('drops short of a solid obstacle and leaves the original scene intact', () => {
    const wall = { ...machine, x: 4, height: 3.5, id: 'wall', scale: .5 };
    const stopped = run([crane, wall, parcel], 190);
    expect(stopped.x).toBeGreaterThan(0);
    expect(stopped.x).toBeLessThanOrEqual(4.000001 - new PlayObject(wall).box.width);
    expect(stopped.y).toBeCloseTo(parcel.height);
    expect(parcel.x).toBe(0);
});

it('leaves the animation decorative in room simulation', () => {
    const play = new SoloPlay({ ...world, objects: [crane, parcel] });
    const inputs = new Map([['driver', idleInput]]);
    for (let i = 0; i < 120; i++) {
        play.advanceRoom(1 / 60, inputs);
    }
    expect(play.advanceRoom(1 / 60, inputs).get('driver')!.poses.find((p) => p.id === 'parcel')).toMatchObject({ x: 0, y: parcel.height });
});

it('lets go on switch off, waits above a player and settles once clear', () => {
    const base = new PlayObject(crane);
    const load = new PlayObject(parcel);
    const space = { objects: [base, load], walkers: [], occupied: new Set<PlayObject>() };
    for (let tick = 1; tick <= 120; tick++) {
        moveTransports(space, tick);
    }
    expect(load.carrier).toBe(base);
    base.animations.clear();
    moveTransports({ ...space, walkers: [{ ...load.box, elevation: 0 }] }, 121);
    expect(load.bottom).toBeGreaterThanOrEqual(1.8 - 1e-8);
    expect(load.carrier).toBeUndefined();
    moveTransports(space, 122);
    expect(load.bottom).toBeCloseTo(0);
});

it('picks up a drawing below a suspended hook and clears the resting outline', () => {
    const load = { ...parcel, height: 0 };
    const hook = { ...crane, height: new PlayObject(load).deck };
    expect(validateWorld({ ...world, objects: [hook, load] })).toEqual([]);
    expect(run([load, hook], 60).y).toBeCloseTo(2);
    expect(run([load, hook], 190)).toMatchObject({ x: 6, y: 0 });
});

const beltClip = transportClip({ kind: 'Conveyor', axis: 'x', distance: 20 });
const belt = { ...machine, id: 'belt', parts: [{ ...arm, clip: beltClip }] };
it('hands a crane load to a running conveyor, then settles beyond the far edge', () => {
    const objects = [crane, parcel, { ...belt, x: 6 }];
    expect(validateWorld({ ...world, objects })).toEqual([]);
    expect(run(objects, 240).x).toBeCloseTo(8);
    const landed = run(objects, 330);
    expect(landed.x).toBeGreaterThanOrEqual(9.3 - 1e-8);
    expect(landed.y).toBeCloseTo(0);
});
it('moves push cargo once per tick across adjacent belts, including loop boundaries', () => {
    const load = { ...parcel, cargo: 'Push' as const };
    const next = { ...belt, id: 'next', x: new PlayObject(belt).box.width };
    expect(run([belt, next, load], 150).x).toBeCloseTo(5);
    expect(run([next, load, belt], 150, 30).x).toBeCloseTo(5);
    expect(run([belt, { ...load, height: load.height + .1 }], 60).x).toEqual(0);
});
it('runs backwards on the front axis and stops before an obstruction', () => {
    const reverse = transportClip({ kind: 'Conveyor', axis: 'z', distance: -10 });
    const conveyor = { ...belt, parts: [{ ...arm, clip: reverse }] };
    expect(run([conveyor, parcel], 15).z).toBeCloseTo(4.75);
    const wall = { ...machine, scale: .5, height: parcel.height, id: 'wall', x: 3 };
    expect(run([belt, parcel, wall], 120).x).toBeCloseTo(.8);
});

it('gives a gripper priority over a belt moving the same parcel', () => {
    const hook = { ...crane, height: parcel.height + new PlayObject(parcel).bounds.height };
    const objects = [belt, hook, parcel];
    expect(validateWorld({ ...world, objects })).toEqual([]);
    expect(run(objects, 90).x).toBeCloseTo(3);
});
it('stops and restarts a named belt without rewinding the parcel', () => {
    const volume = computeVolume(machine.sketch);
    const blocks = Array.from(volume.cells.keys()).filter((i) => volume.cells[i]);
    const { whole, ...track } = arm;
    const conveyor = { ...belt, parts: [{ ...track, blocks, pivot: blocks[0], clip: beltClip }] };
    expect(validateWorld({ ...world, objects: [conveyor, parcel] })).toEqual([]);
    const base = new PlayObject(conveyor);
    const load = new PlayObject(parcel);
    const space = { objects: [base, load], walkers: [], occupied: new Set<PlayObject>() };
    for (let tick = 1; tick <= 30; tick++) {
        moveTransports(space, tick);
    }
    base.animations.clear();
    for (let tick = 31; tick <= 60; tick++) {
        moveTransports(space, tick);
    }
    expect(load.box.x).toBeCloseTo(1);
    base.animations.set(track.id, 61);
    for (let tick = 61; tick <= 90; tick++) {
        moveTransports(space, tick);
    }
    expect(load.box.x).toBeCloseTo(2);
});
