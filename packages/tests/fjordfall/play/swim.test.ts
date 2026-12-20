import {
    MeshLambertMaterial,
    Quaternion,
    Vector3
} from 'three';
import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { designSwimmer } from '../../../../apps/fjordfall/src/drawing/swimmer-design.ts';
import { moveObjects } from '../../../../apps/fjordfall/src/play/move-objects.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import { walkingFootprint } from '../../../../apps/fjordfall/src/play/physics/collision.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { personalities } from '../../../../apps/fjordfall/src/play/swimming/swim.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { visibleDistance } from '../../../../apps/fjordfall/src/play/visible-distance.ts';
import { SELF } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { lagoonSites } from '../../../../apps/fjordfall/src/terrain/lagoon-sites.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { swimmingWater } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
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
        mesh.play({ pose, tick, reduced: false });
        expect(Math.abs(offset(nose))).toBeLessThan(.05);
        sweep.push(offset(tail));
    }
    expect(Math.max(...sweep)).toBeGreaterThan(.15);
    expect(Math.min(...sweep)).toBeLessThan(-.15);
    mesh.play({ pose, tick: 12, reduced: true });
    expect(offset(tail)).toBeCloseTo(0);
    mesh.play({ pose, tick: 20, reduced: false });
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

it('gives the personalities distinct deterministic swimming trajectories', () => {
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

it('feeds a following swimmer, rests briefly and resumes its loop without changing the world', () => {
    const route = [{ ...water, x: water.x - 1, depth: .28 }];
    const swimmer = { ...fish, swim: { ...fish.swim!, mode: 'Follow path' as const, route } };
    const bay = { ...world, objects: [swimmer] };
    const saved = structuredClone(bay);
    const follow = { id: fish.id, mode: 'Follow' as const };
    function run(hz: number) {
        const play = new SoloPlay(bay);
        const start = play.advance(0, idleInput, follow).poses[0];
        expect(play.feed('missing')).toBe(false);
        expect(play.feed(fish.id)).toBe(true);
        expect(play.feed(fish.id)).toBe(false);
        const frames = [];
        for (let i = 1; i <= hz * 5; i++) {
            const frame = play.advance(1 / hz, idleInput, follow);
            if (i % (hz / 2) === 0) {
                frames.push(frame);
            }
        }
        expect(frames[0].food!.x).toBeLessThan(start.x);
        expect(frames[0].poses[0].y).toBeGreaterThan(start.y);
        expect(frames[2].food).toBeUndefined();
        expect(frames[2].message).toMatch(/resting/i);
        expect(frames[3].poses[0].x).toEqual(start.x);
        expect(frames[5].poses[0].x).toBeLessThan(start.x);
        expect(play.feed(fish.id)).toBe(true);
        return frames;
    }
    expect(run(60)).toEqual(run(30));
    expect(bay).toEqual(saved);
});

it('cancels feeding on possession and rejects feeding out of water', () => {
    const play = new SoloPlay(world);
    play.advance(0, idleInput);
    expect(play.feed(fish.id)).toBe(true);
    const frame = play.advance(1 / 60, { ...idleInput, move: 1 }, { id: fish.id, mode: 'Become' });
    expect(frame.food).toBeUndefined();
    expect(frame.poses[0].x).toBeLessThan(fish.x);
    const dry = new SoloPlay({ ...world, terrain: createTerrain('Blank world', 256, 1) });
    expect(dry.feed(fish.id)).toBe(false);
});

it('lazy swimmers take a quiet floating rest and explore again', () => {
    const lazy = { ...fish, swim: { ...fish.swim!, personality: 'Lazy' as const } };
    const play = new SoloPlay({ ...world, objects: [lazy] });
    const poses = Array.from({ length: 600 }, () => play.advance(1 / 60, idleInput).poses[0]);
    const rest = poses.slice(370, 465);
    expect(new Set(rest.map((p) => p.x))).toHaveLength(1);
    expect(new Set(rest.map((p) => p.z))).toHaveLength(1);
    expect(new Set(rest.map((p) => p.y)).size).toBeGreaterThan(1);
    expect(poses.at(-1)!.x).not.toBe(rest[0].x);
});

it('frames both ends and the meal with a margin on portrait phones and wide screens', () => {
    for (const aspect of [390 / 844, 320 / 720, 16 / 9]) {
        const play = new SoloPlay(world);
        expect(play.feed(fish.id)).toBe(true);
        const { camera, food, poses } = play.advance(1 / 60, { ...idleInput, aspect }, { id: fish.id, mode: 'Follow' });
        const planes = frustum({ ...camera, aspect: aspect * .86 });
        const p = poses[0];
        const points = [food!];
        for (const dx of [-2.2, 2.2]) {
            for (const y of [p.y, p.y + 1.6]) {
                for (const dz of [-.3, .3]) {
                    points.push({ x: p.x + dx, y, z: p.z + dz });
                }
            }
        }
        for (const point of points) {
            expect(planes.every((test) => test({ x: point.x - camera.x, y: point.y - camera.y, z: point.z - camera.z }) >= 0)).toBe(true);
        }
    }
});
it('declines a meal when the swimmer is blocked by a solid object or shallow edit', () => {
    const rock = { ...fish, id: 'rock', solid: true, swim: undefined };
    expect(new SoloPlay({ ...world, objects: [rock, fish] }).feed(fish.id)).toBe(false);
    const key = [Math.floor(fish.x), -2, Math.floor(fish.z)].join(',');
    const edited = { ...terrain, edits: { [key]: 'Rock' as const } };
    expect(new SoloPlay({ ...world, terrain: edited }).feed(fish.id)).toBe(false);
});

it.each(['Friendly', 'Shy'] as const)('%s reacts to the closest player and resolves ties by id regardless of join order', (personality) => {
    const a = new Participant('a', { floor: 0, point: walkingFootprint({ x: water.x, z: water.z - 3 }) });
    const b = new Participant('b', { floor: 0, point: walkingFootprint({ x: water.x, z: water.z + 3 }) });
    function turn(players: Participant[]) {
        const body = new PlayObject({ ...fish, swim: { ...fish.swim!, personality } });
        moveObjects(players, { terrain, objects: [body], walkers: [], occupied: new Set() }, 1);
        return Math.sign(body.box.yaw);
    }
    const towardsA = personality === 'Friendly' ? -1 : 1;
    expect(turn([a, b])).toBe(towardsA);
    expect(turn([b, a])).toBe(towardsA);
    b.driver = new PlayObject(createObject(base, 'boat', { x: water.x, z: water.z + 2 }));
    expect(turn([a, b])).toBe(-towardsA);
    b.driver.box = { ...b.driver.box, z: water.z - 2 };
    expect(turn([b])).toBe(towardsA);
});

it('rests for the exact scheduled interval then resumes the same route', () => {
    const swim = {
        ...fish.swim!,
        schedule: { activeSeconds: 1, restSeconds: 2 },
        mode: 'Follow path' as const,
        route: [{ ...water, x: water.x - 3, depth: .12 }]
    };
    const scene = { ...world, objects: [{ ...fish, swim }] };
    const play = new SoloPlay(scene);
    function advance(ticks: number) {
        for (let i = 0; i < ticks; i++) {
            play.advance(1 / 60, idleInput);
        }
        return play.advance(0, idleInput).poses[0];
    }
    const first = advance(60);
    expect(first.x).toBeCloseTo(water.x - 2);
    expect(advance(120)).toEqual(first);
    expect(advance(1).x).toBeLessThan(first.x);
});
it('accepts complete bounded schedules and rejects malformed timing', () => {
    const valid = { activeSeconds: 120, restSeconds: 1 };
    const issues = (schedule: object) => validateWorld(JSON.parse(JSON.stringify({ ...world, objects: [{ ...fish, swim: { ...fish.swim!, schedule } }] })));
    expect(issues(valid)).toEqual([]);
    for (
        const value of [{ activeSeconds: 2 }, { ...valid, restSeconds: 0 }, { ...valid, activeSeconds: 121 }, { ...valid, restSeconds: 1.2 }, {
            ...valid,
            extra: true
        }]
    ) {
        expect(issues(value)).not.toEqual([]);
    }
});

it('keeps food visible when switching from fish follow to free flight during a meal', () => {
    const play = new SoloPlay(world);
    play.advance(0, idleInput, { id: fish.id, mode: 'Follow' });
    expect(play.feed(fish.id)).toBe(true);
    const walking = play.advance(1 / 60, idleInput);
    expect(walking.food).toBeDefined();
    expect(play.advance(0, idleInput, 'Fly').food).toEqual(walking.food);
});

it.each([false, true])('swims nose first at every placement rotation with Become controls (flip %s)', (flip) => {
    const swimmer = designSwimmer(fish, { flip, rounded: false, tail: true, fin: true, eye: true });
    for (const turns of [0, 1, 2, 3]) {
        const item = { ...swimmer, turns };
        const play = new SoloPlay({ ...world, objects: [item] });
        const control = { id: fish.id, mode: 'Become' as const };
        const start = play.advance(0, idleInput, control).poses[0];
        const angle = turns * Math.PI / 2;
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 }, control);
        const next = frame.poses[0];
        const nose = new Vector3(flip ? 1 : -1, 0, 0);
        const forward = nose.clone().applyAxisAngle(new Vector3(0, 1, 0), angle);
        expect((next.x - start.x) * forward.x + (next.z - start.z) * forward.z).toBeGreaterThan(0);
        expect((frame.camera.x - next.x) * forward.x + (frame.camera.z - next.z) * forward.z).toBeLessThan(0);
        const mesh = new CreationMesh(item, new MeshLambertMaterial());
        mesh.root.rotation.set(next.rx, next.yaw, next.rz, 'YXZ');
        mesh.play({ pose: next, tick: frame.tick, reduced: true });
        const part = mesh.pieces[0].surface.mesh;
        expect(nose.clone().applyQuaternion(part.getWorldQuaternion(new Quaternion())).dot(forward)).toBeCloseTo(1);
        mesh.root.rotation.set(0, angle, 0);
        mesh.build();
        expect(nose.applyQuaternion(part.getWorldQuaternion(new Quaternion())).dot(forward)).toBeCloseTo(1);
        mesh.dispose();
    }
});

it('keeps the camera mount and Drive forward aligned with the drawing on a right-facing swimmer', () => {
    const swimmer: WorldObject = {
        ...designSwimmer(fish, { flip: true, rounded: false, tail: false, fin: false, eye: false }),
        turns: 0,
        material: 'Wood',
        forward: 3,
        swim: { ...fish.swim!, mode: 'Follow path', route: [{ ...water, depth: .32 }] },
        camera: { block: 1769, yaw: 0, pitch: 0 },
        rules: [{ id: 'ride', trigger: 'Interact', actions: [{ kind: 'Drive', target: SELF }] }]
    };
    const scene = { ...world, objects: [swimmer] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    play.restoreWalk({ ...water, z: water.z + 1.5, yaw: 0, pitch: -1, thirdPerson: false });
    const entered = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(entered.occupied).toBe(swimmer.id);
    expect.soft(Math.sin(entered.camera.yaw)).toBeCloseTo(-1);
    play.advance(0, { ...idleInput, camera: true });
    const mounted = play.advance(0, { ...idleInput, camera: true });
    expect.soft(mounted.camera.x - water.x).toBeCloseTo(.85);
    expect.soft(mounted.camera.yaw).toBeCloseTo(0);
    const driving = play.advance(1 / 60, { ...idleInput, move: 1 });
    expect(driving.poses[0].x).toBeGreaterThan(water.x);
});

it('uses the full drawing to follow a route but only visible blocks for interaction', () => {
    const right = designSwimmer(fish, { flip: true, rounded: false, tail: true, fin: false, eye: false });
    const swimmer = {
        ...right,
        parts: right.parts!.map((part) => ({ ...part, hidden: true })),
        swim: { ...fish.swim!, mode: 'Follow path' as const, route: [{ ...water, x: water.x + 1, depth: .12 }] }
    };
    const play = new SoloPlay({ ...world, objects: [swimmer] });
    expect(play.advance(1 / 60, idleInput).poses[0].x).toBeGreaterThan(water.x);
    const body = new PlayObject(swimmer);
    const sight = { range: .3, objects: [body], planes: [] };
    const head = { ...water, x: water.x + 2.3, y: .6 };
    const tail = { ...water, x: water.x - 2.3, y: .6 };
    expect(visibleDistance(body, { ...sight, player: head })).toBeCloseTo(.1);
    expect(visibleDistance(body, { ...sight, player: tail })).toBe(Infinity);
});

it('pulses forward and coasts at the end of the stroke even without a decorative fin', () => {
    const jelly = { ...fish, swim: { ...fish.swim!, personality: 'Pulsing' as const } };
    expect(validateWorld({ ...world, objects: [jelly] })).toEqual([]);
    const play = new SoloPlay({ ...world, objects: [jelly] });
    let last = play.advance(0, idleInput).poses[0];
    const strides = [];
    for (let tick = 1; tick <= 60; tick++) {
        const pose = play.advance(1 / 60, idleInput).poses[0];
        expect(pose.swimTicks).toBe(tick);
        strides.push(Math.hypot(pose.x - last.x, pose.z - last.z));
        last = pose;
    }
    expect(strides[14]).toBeGreaterThan(strides[59] * 2);
    expect(strides[59]).toBeGreaterThan(0);
});
