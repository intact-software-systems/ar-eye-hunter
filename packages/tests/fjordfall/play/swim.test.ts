import { MeshLambertMaterial, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { personalities } from '../../../../apps/fjordfall/src/play/swim.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creation-mesh.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { lagoonSites, swimmingWater } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const terrain = createTerrain('Archipelago', 256, 715);
const { water, shore } = lagoonSites(terrain, { radius: 2.3, height: 2 })[0];
const base = { ...createWorld('bay'), terrain };
const fish: WorldObject = {
    ...createObject(base, 'fish', water),
    sketch: createTrout(),
    speed: 2,
    solid: false,
    swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
};
const world = { ...base, objects: [fish] };

it('replays a submerged swimmer after reload, with visible travel, turns and changing depth', () => {
    expect(validateWorld(world)).toEqual([]);
    function replay(hz: number) {
        const play = new SoloPlay(JSON.parse(JSON.stringify(world)));
        const frame = play.advance(0, idleInput);
        expect(frame.camera.x).toBeCloseTo(shore.x);
        expect(frame.camera.z).toBeCloseTo(shore.z);
        const poses = [];
        for (let i = 0; i < hz * 8; i++) {
            const pose = play.advance(1 / hz, idleInput).poses[0];
            expect(swimmingWater(terrain, pose, { radius: Math.hypot(4.4, .6) / 2, height: -pose.y })).toBe(true);
            expect(pose.y).toBeLessThan(-1.55);
            if ((i + 1) % hz === 0) {
                poses.push(pose);
            }
        }
        return poses;
    }
    const frames = replay(30);
    expect(frames).toEqual(replay(60));
    expect(Math.max(...frames.map((p) => Math.hypot(p.x - water.x, p.z - water.z)))).toBeGreaterThan(1);
    expect(new Set(frames.map((p) => p.yaw)).size).toBeGreaterThan(2);
    expect(new Set(frames.map((p) => p.y)).size).toBeGreaterThan(2);
});

it('rejects stranded, conflicting or incomplete swimmers', () => {
    for (const item of [{ ...fish, x: 0, z: 10 }, setAbility(fish, 'Drive', true), { ...fish, swim: { ...fish.swim!, mode: 'Follow path' as const } }]) {
        expect(validateWorld({ ...world, objects: [item] })).not.toEqual([]);
    }
});

it('follows submerged points and respects a stay-nearby radius', () => {
    const route = [{ ...water, x: water.x + 1, depth: .25 }];
    for (const mode of ['Stay nearby', 'Follow path'] as const) {
        const swimmer = { ...fish, swim: { ...fish.swim!, mode, radius: 1, route: mode === 'Follow path' ? route : [] } };
        const scene = { ...world, objects: [swimmer] };
        expect(validateWorld(scene)).toEqual([]);
        const play = new SoloPlay(scene);
        let farthest = 0;
        for (let i = 0; i < 240; i++) {
            const p = play.advance(1 / 60, idleInput).poses[0];
            if (mode === 'Follow path') {
                expect(p.z).toBeCloseTo(water.z);
            }
            farthest = Math.max(farthest, Math.hypot(p.x - water.x, p.z - water.z));
        }
        expect(farthest).toBeGreaterThan(.85);
        expect(farthest).toBeLessThanOrEqual(1.001);
    }
});

it('rejects routes with a dry gap even when both ends are submerged', () => {
    const pond = {
        ...createTerrain('Blank world', 256, 5),
        edits: Object.fromEntries(
            Array.from({ length: 17 }, (_, i) => i - 8).filter((x) => x !== 0).flatMap((x) =>
                Array.from({ length: 7 }, (_, i) => i - 3).flatMap((z) => [-2, -1].map((y) => [[x, y, z].join(','), 'Water' as const]))
            )
        )
    };
    const swimmer = { ...fish, x: -4, z: 0, swim: { ...fish.swim!, mode: 'Follow path' as const, route: [{ x: 4, z: 0, depth: .1 }] } };
    expect(validateWorld({ ...world, terrain: pond, objects: [swimmer] })).not.toEqual([]);
});

it('frames a whole trout with room on both sides on a portrait phone', () => {
    const camera = new SoloPlay(world).advance(0, idleInput).camera;
    const width = (camera.z - fish.z) * 2 * Math.tan(29 * Math.PI / 180) * 390 / 844;
    expect(width).toBeGreaterThan(4.4 * 1.1);
});

it('sweeps the tail further than the nose and restores the authored shape for editing and reduced motion', () => {
    const mesh = new CreationMesh(fish, new MeshLambertMaterial());
    const pose = new SoloPlay(world).advance(0, idleInput).poses[0];
    const surface = mesh.pieces[0].surface.mesh;
    const vertices = surface.geometry.getAttribute('position');
    let nose = 0, tail = 0;
    for (let i = 0; i < vertices.count; i++) {
        if (vertices.getX(i) < vertices.getX(nose)) {
            nose = i;
        }
        if (vertices.getX(i) > vertices.getX(tail)) {
            tail = i;
        }
    }
    function offset(i: number) {
        return surface.getVertexPosition(i, new Vector3()).z - vertices.getZ(i);
    }
    const sweep = [];
    for (let tick = 0; tick < 90; tick += 5) {
        mesh.play(pose, tick, false);
        expect(Math.abs(offset(nose))).toBeLessThan(.05);
        sweep.push(offset(tail));
    }
    expect(Math.max(...sweep)).toBeGreaterThan(.15);
    expect(Math.min(...sweep)).toBeLessThan(-.15);
    mesh.play(pose, 12, true);
    expect(offset(tail)).toBeCloseTo(0);
    mesh.play(pose, 20, false);
    mesh.build();
    expect(offset(tail)).toBeCloseTo(0);
    mesh.dispose();
});

it('follows, steers and dives in solo while preserving the avatar and authored swimmer', () => {
    const play = new SoloPlay(world);
    const start = play.advance(0, idleInput);
    const follow = play.advance(0, idleInput, { id: fish.id, mode: 'Follow' });
    expect(follow.camera).not.toEqual(start.camera);
    const control = { id: fish.id, mode: 'Become' as const };
    const idle = play.advance(1 / 60, idleInput, control);
    expect(idle.poses[0].x).toBeCloseTo(fish.x);
    let frame = idle;
    for (let tick = 0; tick < 18; tick++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1, strafe: 1, lift: -1 }, control);
    }
    expect(frame.poses[0].x).toBeLessThan(fish.x);
    expect(frame.poses[0].yaw).not.toBe(0);
    expect(frame.poses[0].y).toBeLessThan(start.poses[0].y);
    expect(play.advance(0, idleInput).camera).toEqual(start.camera);
    expect(fish.swim?.mode).toBe('Free swim');
    expect(play.advance(0, idleInput, { id: 'missing', mode: 'Follow' }).camera).toEqual(start.camera);
});

it('keeps manual steering inside Stay nearby so autonomous swimming can resume', () => {
    const home = { ...fish, swim: { ...fish.swim!, mode: 'Stay nearby' as const, radius: 1 } };
    const play = new SoloPlay({ ...world, objects: [home] });
    for (let tick = 0; tick < 90; tick++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 }, { id: fish.id, mode: 'Become' });
        expect(Math.hypot(frame.poses[0].x - fish.x, frame.poses[0].z - fish.z)).toBeLessThanOrEqual(1);
    }
});

it('gives the seven personalities distinct deterministic swimming trajectories', () => {
    const traces = personalities.map((personality) => {
        const play = new SoloPlay({ ...world, objects: [{ ...fish, swim: { ...fish.swim!, personality } }] });
        const trace = [];
        for (let tick = 0; tick < 120; tick++) {
            const pose = play.advance(1 / 60, idleInput).poses[0];
            if (tick % 30 === 0) {
                trace.push([pose.x, pose.z, pose.y].map((value) => value.toFixed(2)));
            }
        }
        return JSON.stringify(trace);
    });
    expect(new Set(traces).size).toBe(personalities.length);
});

it('rejects a swim loop that passes through a solid creation between points', () => {
    const pond = {
        ...createTerrain('Blank world', 256, 5),
        edits: Object.fromEntries(
            Array.from({ length: 21 }, (_, i) => i - 10).flatMap((x) =>
                Array.from({ length: 7 }, (_, i) => i - 3).flatMap((z) => [-2, -1].map((y) => [[x, y, z].join(','), 'Water' as const]))
            )
        )
    };
    const swimmer = { ...fish, x: -6, z: 0, swim: { ...fish.swim!, mode: 'Follow path' as const, route: [{ x: 6, z: 0, depth: .1 }] } };
    const block = { ...createObject(world, 'block', { x: 0, z: 0 }), sketch: fish.sketch };
    const scene = { ...world, terrain: pond, objects: [swimmer, block] };
    expect(validateWorld(scene)).toContain('Keep the swim path clear of solid creations.');
    expect(validateWorld({ ...scene, objects: [swimmer, { ...block, solid: false }] })).toEqual([]);
});

it('holds the heading while diving at a waypoint', () => {
    const diver = { ...fish, turns: 1, swim: { ...fish.swim!, mode: 'Follow path' as const, route: [{ ...water, depth: .32 }] } };
    const play = new SoloPlay({ ...world, objects: [diver] });
    const start = play.advance(0, idleInput).poses[0];
    const diving = play.advance(1 / 30, idleInput).poses[0];
    expect(diving.y).toBeLessThan(start.y);
    expect(diving.yaw).toBeCloseTo(start.yaw);
});

it('restores the walking view after a swimmer edit and lands safely if blocked', () => {
    const play = new SoloPlay(world);
    play.advance(0, idleInput);
    const before = play.advance(1 / 60, { ...idleInput, strafe: 1, lookX: .3, lookY: .1, camera: true });
    const view = play.walkingView()!;
    expect(view.thirdPerson).toBe(true);
    expect(view.yaw).not.toBe(0);
    const edited = new SoloPlay({ ...world, objects: [{ ...fish, speed: 1 }] });
    edited.restoreWalk(view);
    expect(edited.advance(0, idleInput).camera).toEqual(before.camera);
    const wall = { ...fish, swim: undefined, solid: true, id: 'wall', x: view.x, z: view.z };
    const blocked = new SoloPlay({ ...world, objects: [wall, fish] });
    blocked.restoreWalk(view);
    expect(blocked.walkingView()).not.toMatchObject({ x: view.x, z: view.z });
});
