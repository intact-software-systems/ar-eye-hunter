import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import {
    adjustLaunch,
    launchNear,
    prepareLaunch,
    type LaunchKind
} from '../../../../apps/fjordfall/src/world/release/launch.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const base = { ...createWorld('home'), sketch: createTrout() };
const source = createObject(base, 'original', { x: 0, z: 7.6 });
function prepare(kind: LaunchKind, destination = base) {
    let n = 0;
    const trial = prepareLaunch({ source, kind, destination, nextId: () => 'new' + (++n) });
    if (typeof trial === 'string') {
        throw Error(trial);
    }
    if ('issue' in trial) {
        throw Error(trial.issue);
    }
    return trial;
}
it.each(['Bird', 'Vehicle', 'Boat', 'Companion', 'Building'] as const)('launches an arbitrary creation as a %s and starts play at the copy', (kind) => {
    const destination = kind === 'Boat' ? { ...base, terrain: starterTerrain('Archipelago') } : base;
    const { world, item } = prepare(kind, destination);
    expect(item.id).not.toBe(source.id);
    expect(item.sketch).toEqual(source.sketch);
    expect(source.abilities).toBeUndefined();
    expect(destination.objects).toEqual([]);
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    play.startAtCreation(item.id);
    const frame = play.advance(0, idleInput);
    const first = frame.poses[0];
    if (kind === 'Companion' || kind === 'Building') {
        expect(frame.occupied).toBeUndefined();
        const d = Math.hypot(frame.camera.x - first.x, frame.camera.z - first.z);
        expect(d).toBeLessThan(10);
        expect((frame.camera.x - first.x) * Math.sin(frame.camera.yaw) + (frame.camera.z - first.z) * Math.cos(frame.camera.yaw)).toBeCloseTo(d);
    }
    else {
        expect(frame.occupied).toBe(item.id);
    }
    for (let tick = 0; tick < 12; tick++) {
        play.advance(1 / 60, { ...idleInput, move: kind === 'Companion' ? 0 : 1 });
    }
    const after = play.advance(0, idleInput).poses[0];
    const travel = Math.hypot(first.x - after.x, first.z - after.z);
    if (kind === 'Building') {
        expect(travel).toBe(0);
    }
    else {
        expect(travel).toBeGreaterThan(.01);
    }
    if (kind === 'Bird') {
        expect(first.y).toBeCloseTo(4);
        const lower = play.advance(.05, { ...idleInput, lift: -1 }).poses[0];
        expect(lower.y).toBeLessThan(first.y);
    }
});
it('explains incompatible abilities, dry worlds and blocked manual positions', () => {
    const input = { source, destination: base, nextId: () => 'copy' };
    const dry = { ...base, terrain: createTerrain('Blank world', 256, 7) };
    expect(prepareLaunch({ ...input, destination: dry, kind: 'Boat' })).toMatchObject({ issue: expect.stringMatching(/water/i) });
    expect(prepareLaunch({ ...input, kind: 'Boat' })).toMatchObject({ surface: 'Water' });
    expect(prepareLaunch({ ...input, source: setAbility(source, 'Drive', true), kind: 'Boat' })).toMatch(/Drive/);
    expect(prepareLaunch({ ...input, source: setAbility(source, 'Follow', true), kind: 'Building' })).toMatch(/Follow/);
    const trial = prepare('Building');
    expect(adjustLaunch(trial, { x: 0, z: 10, turns: 1 })).toMatch(/spot|clear|spawn/i);
    expect(adjustLaunch(trial, { x: 10, z: 1, turns: 1 })).toMatchObject({ item: { x: 10, z: 1, turns: 1 } });
    expect(trial.item.turns).toBe(0);
});

it('turns in the nearest valid spot when a long shape would cover spawn but never redirects a manual move', () => {
    const trial = prepare('Bird');
    const rotated = adjustLaunch(trial, { x: trial.item.x, z: trial.item.z, turns: 1 });
    if (typeof rotated === 'string') {
        throw Error(rotated);
    }
    expect(rotated.item.turns).toBe(1);
    expect(rotated.item.z).toBeLessThan(trial.item.z);
    expect(adjustLaunch(trial, { x: 0, z: 10, turns: 0 })).toMatch(/clear/);
});

it.each(['Bird', 'Vehicle', 'Boat', 'Companion', 'Building'] as const)('frames the entire %s on a portrait phone', (kind) => {
    const destination = kind === 'Boat' ? { ...base, terrain: starterTerrain('Archipelago') } : base;
    const { world, item } = prepare(kind, destination);
    const play = new SoloPlay(world);
    const aspect = 390 / 844;
    play.startAtCreation(item.id, aspect);
    const { camera, poses: [pose] } = play.advance(0, { ...idleInput, aspect });
    for (const dx of [-2.2, 2.2]) {
        for (const dz of [-.3, .3]) {
            for (const h of [0, 1.6]) {
                const p = { x: pose.x + dx - camera.x, y: pose.y + h - camera.y, z: pose.z + dz - camera.z };
                expect(frustum({ ...camera, aspect }).every((plane) => plane(p) >= 0)).toBe(true);
            }
        }
    }
});
it('sets sail with enough water ahead for the first second of travel', () => {
    const { world, item } = prepare('Boat', { ...base, terrain: starterTerrain('Archipelago') });
    const play = new SoloPlay(world);
    play.startAtCreation(item.id);
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(item.z - play.advance(0, idleInput).poses[0].z).toBeGreaterThan(3);
});

it('explains a fully hidden creation before opening a preview without a pose', () => {
    const sketch = { ...base.sketch, depth: 1, grid: base.sketch.grid.map((_, i) => Number(i === 0)) };
    const part = {
        id: 'hidden',
        name: 'hidden',
        blocks: [0],
        locked: false,
        hidden: true,
        pivot: 0,
        axis: 'y' as const,
        travel: 1,
        light: source.light,
        ability: 'Manual' as const
    };
    const result = prepareLaunch({ source: { ...source, sketch, parts: [part] }, destination: base, kind: 'Bird', nextId: () => 'copy' });
    expect(typeof result === 'string' ? result : '').toMatch(/visible|hidden/i);
});

it('keeps horn and lights opt-in for birds while respecting a preconfigured flyer', () => {
    const bird = prepare('Bird');
    expect(bird.item.abilities).toMatchObject({ horn: false, lights: false });
    const configured = setAbility(source, 'Fly', true);
    const result = prepareLaunch({ source: configured, destination: base, kind: 'Bird', nextId: () => 'copy' });
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.item.abilities).toMatchObject({ horn: true, lights: true });
});

it('recovers a failed local search at a distant painted lake and sails through clear water', () => {
    const edits: Record<string, 'Water'> = {};
    for (let x = 52; x < 68; x++) {
        for (let z = -8; z < 8; z++) {
            for (let y = -4; y < 0; y++) {
                edits[[x, y, z].join(',')] = 'Water';
            }
        }
    }
    const destination = { ...base, terrain: { ...starterTerrain('Blank world'), edits } };
    expect(validateWorld(destination)).toEqual([]);
    const search = prepareLaunch({ source, destination, kind: 'Boat', nextId: () => 'boat' });
    expect(search).toMatchObject({ issue: expect.stringMatching(/water/i) });
    if (typeof search === 'string') {
        throw Error(search);
    }
    expect(launchNear(search, { x: 40, z: 0 })).toMatch(/water/i);
    const trial = launchNear(search, { x: 60, z: 0 });
    if (typeof trial === 'string') {
        throw Error(trial);
    }
    expect(trial.item).toMatchObject({ id: 'boat', x: 60, z: 0 });
    expect(adjustLaunch(trial, { x: 60, z: -5, turns: 0 })).toMatch(/water/i);
    const shore = launchNear(trial, { x: 60, z: -5 });
    expect(shore).toMatchObject({ item: { id: 'boat', x: 60, z: -3.5 } });
    const play = new SoloPlay(trial.world);
    play.startAtCreation(trial.item.id);
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1, turn: .1 });
    }
    const frame = play.advance(0, idleInput);
    expect(frame.occupied).toBe('boat');
    expect(frame.poses[0].z).toBeLessThan(-3);
    expect(frame.poses[0].x).not.toBe(60);
    expect(destination.objects).toEqual([]);
    expect(source.abilities).toBeUndefined();
});

it.each(['Bird', 'Vehicle', 'Companion', 'Building'] as const)('moves a valid %s preview to the chosen area without duplicating its copy', (kind) => {
    const destination = { ...base, terrain: starterTerrain('Blank world') };
    const trial = prepare(kind, destination);
    const moved = launchNear(trial, { x: -76, z: 64 });
    if (typeof moved === 'string') {
        throw Error(moved);
    }
    expect(moved.item).toMatchObject({ id: trial.item.id, x: -76, z: 64 });
    expect(moved.world.objects).toEqual([moved.item]);
    expect(destination.objects).toEqual([]);
    expect(launchNear(trial, { x: 129, z: 64 })).toMatch(/map/i);
});

it('refuses to turn a boat into a separate lake when the selected channel is too narrow', () => {
    const edits: Record<string, 'Water'> = {};
    for (const x of [60, 72, 73, 74, 75, 76, 77, 78, 79]) {
        for (let z = -5; z <= 3; z++) {
            for (let y = -4; y < 0; y++) {
                edits[[x, y, z].join(',')] = 'Water';
            }
        }
    }
    const destination = { ...base, terrain: { ...starterTerrain('Blank world'), edits } };
    const sketch = { ...source.sketch, grid: source.sketch.grid.map((_, index) => Number(index === 0)) };
    const search = prepareLaunch({ source: { ...source, sketch }, destination, kind: 'Boat', nextId: () => 'boat' });
    if (typeof search === 'string') {
        throw Error(search);
    }
    const point = { x: 60.5, z: 0 };
    const trial = launchNear(search, point);
    if (typeof trial === 'string') {
        throw Error(trial);
    }
    expect(trial.item).toMatchObject({ ...point, turns: 0 });
    expect(adjustLaunch(trial, { ...point, turns: 1 })).toMatch(/water.*4 m/i);
});

it.each(
    [
        ['Fly', 'Vehicle', 0],
        ['Drive', 'Bird', 4]
    ] as const
)('keeps %s when launching a copy as a %s', (existing, kind, initialHeight) => {
    const original = setAbility({ ...source, speed: 5 }, existing, true);
    const result = prepareLaunch({ source: original, kind, destination: base, nextId: () => 'copy' });
    if (typeof result === 'string' || 'issue' in result) {
        throw Error(typeof result === 'string' ? result : result.issue);
    }
    expect(original.abilities?.enabled).toEqual([existing]);
    expect(result.item.abilities?.enabled.toSorted()).toEqual(['Drive', 'Fly']);
    expect(result.item.abilities).toMatchObject({ horn: true, lights: true });
    expect(result.item.speed).toBe(5);
    const session = new SoloPlay(result.world);
    session.startAtCreation(result.item.id);
    const start = session.advance(0, idleInput);
    expect(start.occupied).toBe(result.item.id);
    expect(start.poses[0].y).toBeCloseTo(initialHeight);
    const movement = session.advance(.1, { ...idleInput, move: 1 });
    expect(movement.poses[0].z).toBeLessThan(start.poses[0].z);
    const airborne = session.advance(.1, { ...idleInput, lift: 1 });
    expect(airborne.poses[0].y).toBeGreaterThan(initialHeight);
});
