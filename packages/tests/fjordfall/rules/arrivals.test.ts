import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { ArrivalSensors } from '../../../../apps/fjordfall/src/rules/arrival-sensors.ts';
import { SELF, type ObjectRule } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const station = createObject(world, 'station', { x: 0, z: 5 });
const bell: ObjectRule = { id: 'bell', trigger: 'Cargo arrives', actions: [{ kind: 'Play sound', sound: 'Bell', target: SELF }] };
const chime: ObjectRule = { id: 'chime', trigger: 'Creation arrives', actions: [{ kind: 'Play sound', sound: 'Chime', target: SELF }] };
const sensor = { ...station, rules: [bell, chime] };
const box = { ...station, id: 'box', height: new PlayObject(station).deck, scale: .5 };
const parcel = { ...box, cargo: 'Lift' as const };
const scene = { ...world, objects: [sensor, parcel] };

it('accepts saved arrival rules and rings once while a parcel stays on the sensor', () => {
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    expect(play.advance(1 / 60, idleInput).sounds).toEqual(['Bell', 'Chime']);
    for (let i = 0; i < 100; i++) {
        expect(play.advance(1 / 60, idleInput).sounds).toEqual([]);
    }
    expect(new SoloPlay(scene).advance(1 / 60, idleInput).sounds).toEqual(['Bell', 'Chime']);
});

it('distinguishes ordinary drawings, hovering loads and player input from delivered cargo', () => {
    expect(new SoloPlay({ ...world, objects: [sensor, box] }).advance(1 / 60, idleInput).sounds).toEqual(['Chime']);
    const above = { ...parcel, height: parcel.height + .05 };
    expect(new SoloPlay({ ...world, objects: [sensor, above] }).advance(1 / 60, idleInput).sounds).toEqual([]);
    const room = new SoloPlay(scene).advanceRoom(1 / 60, new Map([['guest', idleInput]]));
    expect(room.get('guest')!.sounds).toEqual([]);
});

it('rearms per drawing and batches simultaneous arrivals into a single switch pulse', () => {
    const detector = new PlayObject(sensor);
    const first = new PlayObject(parcel);
    const second = new PlayObject({ ...parcel, id: 'next' });
    const sensors = new ArrivalSensors();
    const space = { objects: [detector, first, second], walkers: [], occupied: new Set<PlayObject>() };
    function pulse() {
        sensors.sample(space);
        return sensors.triggered(detector, 'Cargo arrives');
    }
    expect(pulse()).toBe(true);
    expect(pulse()).toBe(false);
    second.box = { ...second.box, x: 10 };
    expect(pulse()).toBe(false);
    second.box = { ...second.box, x: 0 };
    expect(pulse()).toBe(true);
    second.carrier = first;
    expect(pulse()).toBe(false);
    second.carrier = undefined;
    expect(pulse()).toBe(true);
    space.occupied.add(second);
    expect(pulse()).toBe(false);
});
it('schedules one delayed action after arrival even when several ticks run in a frame', () => {
    const delayed: ObjectRule = { ...bell, actions: [{ kind: 'Wait', seconds: 1, target: SELF }, ...bell.actions] };
    const play = new SoloPlay({ ...world, objects: [{ ...station, rules: [delayed] }, parcel] });
    const sounds = [];
    for (let i = 0; i < 60; i++) {
        sounds.push(...play.advance(1 / 30, idleInput).sounds);
    }
    expect(sounds).toEqual(['Bell']);
});
