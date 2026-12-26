import { expect, it } from 'vitest';

import { setAbility } from '../../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { wholeCreation } from '../../../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { transportClip } from '../../../../../apps/fjordfall/src/parts/transport/transport-clip.ts';
import { PlayObject } from '../../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { SELF } from '../../../../../apps/fjordfall/src/rules/object-rule.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const base = createObject(world, 'belt', { x: -3, z: 1 });
const part = { ...wholeCreation(base), id: 'tool' };
const start = { kind: 'Switch on', target: SELF, name: part.id } as const;
const arrival = { id: 'sense', trigger: 'Cargo arrives', actions: [start] } as const;
const belt = transportClip({ kind: 'Conveyor', axis: 'x', distance: 20 });
const hook = transportClip({ kind: 'Gripper', axis: 'x', distance: 60, rise: 20 });
const station = { ...base, name: 'Belt', parts: [{ ...part, clip: belt }], rules: [arrival] };
const parcel = { ...base, id: 'parcel', name: 'Post', scale: .5, cargo: 'Lift' as const, height: new PlayObject(base).deck };
const crane = { ...station, id: 'hook', name: 'Hook', x: base.x + new PlayObject(base).box.width, parts: [{ ...part, clip: hook }] };

it('follows only the selected line while another parcel moves and reaches a hook', () => {
    const parallel = [station, parcel, crane].map((item) => ({ ...item, id: 'other' + item.id, name: 'Other' + item.name, z: -4 }));
    const wall = { ...base, id: 'wall', name: 'Wall', x: crane.x, height: parcel.height };
    const scene = { ...world, objects: [...parallel, station, parcel, wall] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene, station.id, { mode: 'trial', test: 'machine' });
    expect(play.advance(1 / 60, idleInput).machineTrace).toContain('Belt · ◉ Detect Post → ▶ Start → ➜ Move Post');
    for (let tick = 1; tick < 80; tick++) {
        play.advance(1 / 60, idleInput);
    }
    const frame = play.advance(0, idleInput);
    expect(frame.machineTrace).toContain('Post blocked by Wall');
    expect(frame.message).not.toContain('Other');
    expect(frame.camera.x).toBe(frame.poses.find((pose) => pose.id === parcel.id)?.x);
    expect(frame.camera.x).toBeGreaterThan(parcel.x);
    expect(new SoloPlay(scene).advance(1 / 60, idleInput).machineTrace).toBeUndefined();
});

it('explains a push-only parcel at a gripper without claiming a pickup', () => {
    const scene = { ...world, objects: [station, { ...parcel, cargo: 'Push' as const }, crane] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene, station.id, { mode: 'trial', test: 'machine' });
    for (let tick = 0; tick < 80; tick++) {
        play.advance(1 / 60, idleInput);
    }
    const frame = play.advance(0, idleInput);
    expect(frame.machineTrace).toContain('Hook needs Lift cargo');
    expect(frame.machineTrace).not.toContain('gripped');
});

it('shows both activated outputs when a sensor starts more than one belt', () => {
    const second = { ...station, id: 'second', name: 'Relay', z: -4, rules: [] };
    const trigger = { ...arrival, actions: [{ ...start, target: second.id }, start] };
    const scene = { ...world, objects: [{ ...station, rules: [trigger] }, parcel, second] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene, station.id, { mode: 'trial', test: 'machine' });
    const frame = play.advance(1 / 60, idleInput);
    expect(frame.machineTrace).toContain('Relay on');
    expect(frame.machineTrace).toContain('▶ Start');
    expect(frame.machineTrace).not.toContain('Relay moved');
});

it('lets a drivable crane pick up its own arrival just as in idle play', () => {
    const truck = setAbility({ ...crane, x: parcel.x }, 'Drive', true);
    const scene = { ...world, objects: [truck, parcel] };
    expect(validateWorld(scene)).toEqual([]);

    const idle = new SoloPlay(scene).advance(1 / 60, idleInput);
    expect(idle.message).toBe('Gripped Post');

    const trial = new SoloPlay(scene, truck.id, { mode: 'trial', test: 'machine' });
    const frame = trial.advance(1 / 60, idleInput);
    expect(frame.machineTrace).toContain('Hook gripped Post');
    expect(frame.occupied).toBeUndefined();
    expect(frame.poses).toEqual(idle.poses);
});

it('traces a cargo-triggered Start animation without adding a switch hint to ordinary play', () => {
    const relay = { ...station, id: 'relay', name: 'Relay', z: -4, rules: [] };
    const action = { kind: 'Start animation', target: relay.id, name: part.id } as const;
    const sensor = { ...base, name: 'Sensor', rules: [{ ...arrival, actions: [action] }] };
    const scene = { ...world, objects: [sensor, parcel, relay] };
    expect(validateWorld(scene)).toEqual([]);

    const idle = new SoloPlay(scene).advance(1 / 60, idleInput);
    expect(idle.poses.find((pose) => pose.id === relay.id)?.animations).toEqual([{ id: part.id, start: 1 }]);
    expect(idle.message).toBe('');

    const trial = new SoloPlay(scene, sensor.id, { mode: 'trial', test: 'machine' });
    const frame = trial.advance(1 / 60, idleInput);
    expect(frame.machineTrace).toContain('Sensor · ◉ Detect Post → Relay on');
});
