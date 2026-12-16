import { expect, it } from 'vitest';

import { setAbility } from '../../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { sweep } from '../../../../../apps/fjordfall/src/play/physics/sweep.ts';
import { canAdvance } from '../../../../../apps/fjordfall/src/play/physics/travel-clearance.ts';
import { unloadCargo } from '../../../../../apps/fjordfall/src/play/physics/unload-cargo.ts';
import { PlayObject } from '../../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { overlaps } from '../../../../../apps/fjordfall/src/world/geometry/footprint.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const truck = setAbility(createObject(world, 'truck', { x: 0, z: 8 }), 'Drive', true);
const crate = { ...createObject(world, 'crate', { x: 0, z: 5 }), cargo: 'Push' as const };

function drive(objects: PlayObject[], occupied = new Set<PlayObject>()) {
    const driver = new PlayObject(truck);
    return sweep({ driver, from: driver.box, to: { ...driver.box, z: -1 }, space: { inventions: true, objects, walkers: [], occupied } });
}

it('pushes a chain until the last load meets a wall without crushing either drawing', () => {
    const first = new PlayObject(crate);
    const second = new PlayObject({ ...crate, id: 'second', z: 3 });
    const wall = new PlayObject({ ...truck, id: 'wall', z: 1 });
    const result = drive([second, wall, first]);
    expect(second.box.z).toBeLessThan(3);
    expect(result.stopped).toBe(true);
    expect(overlaps(first.box, result.box)).toBe(false);
    expect(overlaps(second.box, first.box)).toBe(false);
    expect(overlaps(second.box, wall.box)).toBe(false);
    expect(crate.z).toBe(5);
});

it('leaves occupied and fixed drawings in place', () => {
    const load = new PlayObject(crate);
    expect(drive([load], new Set([load])).stopped).toBe(true);
    expect(load.box.z).toBe(5);
    const fixed = new PlayObject({ ...truck, id: 'fixed', z: 5 });
    expect(drive([fixed]).stopped).toBe(true);
    expect(fixed.box.z).toBe(5);
});

it('moves saved cargo along a platform route at the same rate across frame splits', () => {
    const platform = setAbility(setAbility(truck, 'Drive', false), 'Move', true);
    const scene = { ...world, objects: [{ ...platform, abilities: { ...platform.abilities!, route: [{ x: 0, z: 1 }] } }, crate] };
    expect(validateWorld(scene)).toEqual([]);
    function replay(hz: number) {
        const play = new SoloPlay(scene);
        for (let i = 0; i < hz; i++) {
            play.advance(1 / hz, idleInput);
        }
        return play.advance(0, idleInput).poses.find((pose) => pose.id === 'crate')!.z;
    }
    expect(replay(60)).toBeLessThan(2);
    expect(replay(30)).toEqual(replay(60));
    expect(replay(144)).toEqual(replay(60));
});

const parcel = { ...crate, name: 'Parcel', cargo: 'Lift' as const };
const interact = { ...idleInput, interact: true };
function approach() {
    const play = new SoloPlay({ ...world, objects: [truck, parcel] });
    expect(play.advance(1 / 60, interact).occupied).toEqual('truck');
    for (let i = 0; i < 65; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    return play;
}

it('lifts a touching drawing, carries it to a new spot and unloads before leaving the seat', () => {
    const play = approach();
    const before = play.advance(1 / 60, idleInput);
    expect(before.prompt).toEqual('Lift Parcel');
    const loaded = play.advance(1 / 60, interact);
    expect(loaded.prompt).toEqual('Unload Parcel');
    for (let i = 0; i < 40; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const moving = play.advance(1 / 60, idleInput);
    const cargo = moving.poses.find((p) => p.id === 'crate')!;
    const vehicle = moving.poses.find((p) => p.id === 'truck')!;
    expect(cargo.y).toBeGreaterThan(vehicle.y);
    expect(cargo.z).toEqual(vehicle.z);
    expect(cargo.z).toBeLessThan(4);
    const released = play.advance(1 / 60, interact);
    const landed = released.poses.find((p) => p.id === 'crate')!;
    expect(landed.y).toEqual(0);
    expect(landed.x).not.toEqual(vehicle.x);
    expect(released.occupied).toBe('truck');
    expect(play.advance(1 / 60, interact).occupied).toBeUndefined();
    expect(parcel.z).toBe(5);
});

function loadedTruck() {
    const carrier = new PlayObject(truck);
    const cargo = new PlayObject({ ...parcel, z: truck.z });
    cargo.carrier = carrier;
    carrier.load = cargo;
    cargo.altitude = carrier.deck;
    return { carrier, cargo };
}
it('keeps lifted cargo solid for other moving drawings', () => {
    const { carrier, cargo } = loadedTruck();
    const other = new PlayObject({ ...truck, id: 'other', height: carrier.deck + .1, x: 8 });
    expect(canAdvance({ ...other.box, x: 0 }, other, { objects: [carrier, cargo], occupied: new Set(), walkers: [] })).toBe(false);
});
it('skips a landing spot under a roof that would cut through the descending load', () => {
    const { carrier, cargo } = loadedTruck();
    const roof = new PlayObject({ ...truck, id: 'roof', height: carrier.deck + .1, x: carrier.box.width + .08 });
    unloadCargo(cargo, carrier, { objects: [carrier, cargo, roof], occupied: new Set(), walkers: [] });
    expect(cargo.carrier).toBeUndefined();
    expect(overlaps(cargo.box, roof.box)).toBe(false);
});
it('lands a loaded flyer on dry ground to unload even without wheels', () => {
    const plane = setAbility(setAbility(truck, 'Drive', false), 'Fly', true);
    const play = new SoloPlay({ ...world, objects: [plane, { ...parcel, z: 8 - new PlayObject(truck).box.depth - .01 }] });
    play.advance(1 / 60, interact);
    expect(play.advance(1 / 60, interact).prompt).toBe('Unload Parcel');
    for (const lift of [1, 1, -1, -1, -1]) {
        play.advance(1 / 60, { ...idleInput, lift });
    }
    expect(play.advance(1 / 60, interact).prompt).toBe('Exit Creation 1');
});

it('keeps invention movement out of room simulations', () => {
    const play = new SoloPlay({ ...world, objects: [truck, parcel] });
    const inputs = new Map([['driver', interact]]);
    play.advanceRoom(1 / 60, inputs);
    for (let i = 0; i < 65; i++) {
        play.advanceRoom(1 / 60, new Map([['driver', { ...idleInput, move: 1 }]]));
    }
    const frame = play.advanceRoom(1 / 60, new Map([['driver', idleInput]])).get('driver')!;
    expect(frame.prompt).toBe('Exit Creation 1');
    expect(frame.poses.find((p) => p.id === 'crate')).toMatchObject({ z: 5, y: 0 });
});
