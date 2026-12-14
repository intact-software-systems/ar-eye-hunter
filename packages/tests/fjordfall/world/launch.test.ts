import { expect, it } from 'vitest';
import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { adjustLaunch, launchTypes, prepareLaunch } from '../../../../apps/fjordfall/src/world/launch.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const base = { ...createWorld('home'), sketch: createTrout() };
const source = createObject(base, 'original', { x: 0, z: 7.6 });
function prepare(kind: typeof launchTypes[number], destination = base) {
    let n = 0;
    const trial = prepareLaunch({ source, kind, destination, nextId: () => 'new' + (++n) });
    if (typeof trial === 'string') {
        throw Error(trial);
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
    const input = { source, destination: base, nextId: () => crypto.randomUUID() };
    expect(prepareLaunch({ ...input, kind: 'Boat' })).toMatch(/water/i);
    expect(prepareLaunch({ ...input, source: setAbility(source, 'Drive', true), kind: 'Bird' })).toMatch(/Drive/);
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
    const result = prepareLaunch({ source: { ...source, sketch, parts: [part] }, destination: base, kind: 'Bird', nextId: () => crypto.randomUUID() });
    expect(typeof result === 'string' ? result : '').toMatch(/visible|hidden/i);
});

it('keeps horn and lights opt-in for birds while respecting a preconfigured flyer', () => {
    const bird = prepare('Bird');
    expect(bird.item.abilities).toMatchObject({ horn: false, lights: false });
    const configured = setAbility(source, 'Fly', true);
    const result = prepareLaunch({ source: configured, destination: base, kind: 'Bird', nextId: () => crypto.randomUUID() });
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.item.abilities).toMatchObject({ horn: true, lights: true });
});
