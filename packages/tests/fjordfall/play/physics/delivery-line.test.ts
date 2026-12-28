import { expect, it } from 'vitest';

import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { wholeCreation } from '../../../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { transportClip } from '../../../../../apps/fjordfall/src/parts/transport/transport-clip.ts';
import { PlayObject } from '../../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { SELF, type ObjectRule } from '../../../../../apps/fjordfall/src/rules/object-rule.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const base = createObject(world, 'crane', { x: 0, z: 4 });
const part = { ...wholeCreation(base), id: 'tool' };
const start = { kind: 'Switch on', target: SELF, name: part.id } as const;
const arrival: ObjectRule = { id: 'receive', trigger: 'Cargo arrives', actions: [start] };
const hook = transportClip({ kind: 'Gripper', axis: 'x', distance: 60, rise: 20 });
const tread = transportClip({ kind: 'Conveyor', axis: 'x', distance: 20 });
const crane = { ...base, parts: [{ ...part, clip: hook }], rules: [arrival] };
const belt = { ...base, id: 'belt', x: 6, parts: [{ ...part, clip: tread }], rules: [arrival] };
const parcel = { ...base, id: 'parcel', height: new PlayObject(base).deck, scale: .5, cargo: 'Lift' as const };
const station = {
    ...base,
    id: 'station',
    x: 6 + new PlayObject(base).box.width,
    rules: [{ ...arrival, actions: [{ kind: 'Play sound', target: SELF, sound: 'Bell' }] } satisfies ObjectRule]
};

it('starts a crane, hands off to an idle belt and rings at the destination without player input', () => {
    for (const objects of [[crane, belt, station, parcel], [parcel, station, belt, crane]]) {
        const scene = { ...world, objects };
        expect(validateWorld(scene)).toEqual([]);
        const play = new SoloPlay(scene);
        const sounds = [];
        for (let tick = 1; tick <= 360; tick++) {
            const frame = play.advance(1 / 60, idleInput);
            sounds.push(...frame.sounds);
            if (tick === 120) {
                expect(frame.poses.find((p) => p.id === 'belt')!.animations).toEqual([]);
            }
            if (tick === 210) {
                expect(frame.poses.find((p) => p.id === 'belt')!.animations).toHaveLength(1);
            }
        }
        expect(sounds).toEqual(['Bell']);
        expect(play.advance(0, idleInput).poses.find((p) => p.id === 'parcel')!.x).toBeGreaterThan(9);
        expect(parcel.x).toBe(0);
    }
});
it('keeps an in-flight grip when another sensor signals the same crane', () => {
    const relay = {
        ...station,
        rules: [{ ...arrival, actions: [{ kind: 'Wait', target: SELF, seconds: 1 }, { ...start, target: crane.id }] } satisfies ObjectRule]
    };
    const second = { ...parcel, id: 'second', x: station.x };
    const play = new SoloPlay({ ...world, objects: [crane, parcel, relay, second] });
    for (let tick = 0; tick < 125; tick++) {
        play.advance(1 / 60, idleInput);
    }
    const frame = play.advance(0, idleInput);
    expect(frame.poses.find((p) => p.id === crane.id)!.animations).toEqual([{ id: part.id, start: 1 }]);
    expect(frame.poses.find((p) => p.id === 'parcel')!.x).toBeCloseTo(6);
});

it('lets the receiving drawing stop the sending belt as the parcel arrives', () => {
    const stop: ObjectRule = { ...arrival, actions: [{ kind: 'Stop animation', target: belt.id, name: part.id }] };
    const receiving = { ...station, rules: [stop] };
    const scene = { ...world, objects: [belt, receiving, { ...parcel, x: belt.x }] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, idleInput);
    }
    const stopped = play.advance(0, idleInput);
    expect(stopped.message).toBe(belt.name + ' · Off');
    expect(stopped.poses.find((p) => p.id === belt.id)!.animations).toEqual([]);
    const x = stopped.poses.find((p) => p.id === 'parcel')!.x;
    expect(x).toBeGreaterThan(7);
    expect(play.advance(1 / 30, idleInput).poses.find((p) => p.id === 'parcel')!.x).toEqual(x);
});
it('toggles a remote part once per distinct parcel while the first remains on the station', () => {
    const toggle: ObjectRule = { ...arrival, actions: [{ kind: 'Toggle animation', target: crane.id, name: part.id }] };
    const receiving = { ...station, rules: [toggle] };
    const remote = { ...crane, rules: [] };
    const waiting = { ...parcel, id: 'waiting', x: station.x + 1.1 };
    const scene = { ...world, objects: [remote, belt, receiving, waiting, { ...parcel, x: belt.x }] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    expect(play.advance(1 / 60, idleInput).poses.find((p) => p.id === remote.id)!.animations).toHaveLength(1);
    for (let i = 0; i < 75; i++) {
        play.advance(1 / 60, idleInput);
    }
    const frame = play.advance(0, idleInput);
    expect(frame.poses.find((p) => p.id === remote.id)!.animations).toEqual([]);
    expect(frame.message).toBe(remote.name + ' · Off');
});
