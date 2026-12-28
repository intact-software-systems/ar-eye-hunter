import * as THREE from 'three';
import { expect, it } from 'vitest';

import { proposePower } from '../../../../apps/fjordfall/src/abilities/movement-power.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { computeSize, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { nearClip, verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { BuildCamera } from '../../../../apps/fjordfall/src/scene/camera/build-camera.ts';
import { createVoxelMesh } from '../../../../apps/fjordfall/src/scene/voxel-mesh.ts';
import { motionPreview } from '../../../../apps/fjordfall/src/swimming/motion-picker.tsx';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { groundLevel, terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { findSpot } from '../../../../apps/fjordfall/src/world/release/find-spot.ts';

const world = createWorld('bay');
const item = {
    ...createObject(world, 'boat', { x: 2, z: 4 }),
    sketch: {
        ...world.sketch,
        depth: 4,
        grid: world.sketch.grid.map((_, i) => Number(i % 64 < 32 && i < 12 * 64))
    }
};
const workshop = { worldId: world.id, mode: 'Create', item } as const;
const perspective = (aspect: number) => new THREE.PerspectiveCamera(verticalFovDegrees, aspect, nearClip, 300);

function tab() {
    const records = new Map<string, string>();
    return {
        getItem: (key: string) => records.get(key) ?? null,
        setItem: (key: string, value: string) => {
            records.set(key, value);
        }
    };
}

function coverage(camera: THREE.Camera) {
    const screen = new THREE.Box3(new THREE.Vector3(-1.6, 0, -.2), new THREE.Vector3(1.6, 1.2, .2))
        .translate(new THREE.Vector3(item.x, 0, item.z))
        .applyMatrix4(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    expect(screen.min.x).toBeGreaterThan(-1);
    expect(screen.min.y).toBeGreaterThan(-1);
    expect(screen.max.x).toBeLessThan(1);
    expect(screen.max.y).toBeLessThan(1);
    return Math.max(screen.max.x - screen.min.x, screen.max.y - screen.min.y) / 2;
}

it('keeps a single block in view throughout a Bob preview even after switching moves', () => {
    const dot = { ...item, sketch: { ...item.sketch, depth: 1, grid: item.sketch.grid.map((_, i) => Number(i === 0)) } };
    const build = new BuildCamera(perspective(1));
    for (const motion of ['Spin', 'Bob'] as const) {
        const model = motionPreview(dot, motion).world.objects[0];
        build.open({ ...workshop, purpose: 'motion', item: model });
    }
    // One 0.1-unit block travels three block heights.
    for (const y of [0, .4]) {
        const point = new THREE.Vector3(dot.x, y, dot.z).project(build.camera);
        expect(Math.abs(point.y)).toBeLessThan(1);
    }
});

it.each([1.8, 0.45])('fits the occupied bounds in the limiting dimension at aspect %f', (aspect) => {
    const lens = perspective(aspect);
    const build = new BuildCamera(lens);
    build.focus(item);
    lens.updateMatrixWorld();
    expect(coverage(build.camera)).toBeCloseTo(0.7, 2);
    lens.aspect = 1 / aspect;
    lens.updateProjectionMatrix();
    build.resize();
    expect(coverage(build.camera)).toBeCloseTo(0.7, 2);
});

it.each(
    [
        ['Front', 4],
        ['Back', 5],
        ['Right', 0],
        ['Left', 1],
        ['Top', 2],
        ['Bottom', 3]
    ] as const
)('picks the %s voxel face through an exact orthographic projection', (view, face) => {
    const build = new BuildCamera(perspective(0.45));
    build.open(workshop);
    build.snap(view);
    expect(build.camera).toBeInstanceOf(THREE.OrthographicCamera);
    expect(coverage(build.camera)).toBeCloseTo(0.7, 2);
    const { mesh, faces } = createVoxelMesh(computeVolume(item.sketch), new THREE.MeshLambertMaterial());
    mesh.position.set(item.x, 0, item.z);
    mesh.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0.02, 0.02), build.camera);
    const hit = ray.intersectObject(mesh)[0];
    expect(faces[Math.floor(hit.faceIndex! / 2)] % 6).toBe(face);
    mesh.geometry.dispose();
    mesh.material.dispose();
});

it('reveals the illustrated side regardless of travel, then snaps around the shortest arc', () => {
    const build = new BuildCamera(perspective(1));
    build.open({ ...workshop, item: { ...item, forward: 1 } });
    build.reveal(0);
    expect(build.camera.position.x).toBeCloseTo(item.x);
    expect(build.camera.position.z).toBeGreaterThan(item.z);
    build.reveal(1);
    expect(build.camera.position.x).toBeGreaterThan(item.x);
    build.snap('Left');
    build.snap('Front', 0);
    expect(build.view).toBe('Front');
    expect(build.angles.yaw).toBeCloseTo(-Math.PI / 2);
    build.snap('Front', 0.5);
    expect(build.angles.yaw).toBeCloseTo(-Math.PI / 4);
    build.snap('Front', 1);
    expect(build.angles.yaw).toBeCloseTo(0);
    expect(build.camera.position.x).toBeLessThan(item.x);
});

it('relabels the visible side when Right becomes front without moving the camera', () => {
    const build = new BuildCamera(perspective(1.6));
    build.open(workshop);
    build.snap('Right');
    const position = build.camera.position.clone();
    expect(build.angles.yaw).toBeCloseTo(Math.PI / 2);
    expect(build.open({ ...workshop, item: { ...item, forward: 1 } })).toBe('unchanged');
    expect(build.view).toBe('Front');
    expect(build.angles.yaw).toBeCloseTo(0);
    expect(build.camera.position.distanceTo(position)).toBeCloseTo(0);
});

it.each(['Top', 'Bottom'] as const)('retains the visible %s orientation after a forward change and reload', (view) => {
    const session = tab();
    const live = new BuildCamera(perspective(1.6), session);
    live.open(workshop);
    live.snap(view);
    const before = live.camera.quaternion.clone();
    const changed = { ...workshop, item: { ...item, forward: 1 } };
    live.open(changed);
    expect(live.camera.quaternion.angleTo(before)).toBeCloseTo(0);
    const restored = new BuildCamera(perspective(1.6), session);
    expect(restored.open(changed)).toBe('restored');
    expect(restored.view).toBe(view);
    expect(restored.camera.quaternion.angleTo(live.camera.quaternion)).toBeCloseTo(0);
    expect(restored.angles.yaw).toBeCloseTo(live.angles.yaw);
});

it('keeps the visible 3D orientation when a rotated Build item is restored', () => {
    const session = tab();
    const live = new BuildCamera(perspective(1.6), session);
    const placement = { ...workshop, mode: 'Build' as const };
    live.open(placement);
    const changed = { ...placement, item: { ...item, turns: 1 } };
    live.open(changed);
    live.flush();
    const restored = new BuildCamera(perspective(1.6), session);
    restored.open(changed);
    expect(restored.camera.quaternion.angleTo(live.camera.quaternion)).toBeCloseTo(0);
});

it('snaps to a lower corner and supports screen-plane pan and zoom without losing the projection', () => {
    const build = new BuildCamera(perspective(1.3));
    build.open(workshop);
    build.snap('Back bottom right');
    expect(build.angles.yaw).toBeCloseTo(3 * Math.PI / 4);
    expect(build.angles.elevation).toBeCloseTo(-Math.asin(1 / Math.sqrt(3)));
    const before = build.center.clone();
    build.pan(65, 50, 500);
    const after = before.project(build.camera);
    expect(after.x).toBeCloseTo(0.2);
    expect(after.y).toBeCloseTo(-0.2);
    build.orbit(0, 0, 0.5);
    expect(build.camera).toBeInstanceOf(THREE.OrthographicCamera);
    build.orbit(0.2, 0.1, 1);
    expect(build.view).toBe('Free');
    expect(build.camera).toBeInstanceOf(THREE.PerspectiveCamera);
    expect(build.camera.position.y).toBeLessThan(build.center.y);
});

it('isolates Build and Create cameras through play, navigation, renderer replacement and reload', () => {
    const session = tab();
    const lens = perspective(1);
    const build = new BuildCamera(lens, session);
    const landscape = { ...workshop, mode: 'Build' as const };
    expect(build.open(landscape)).toBe('fresh');
    build.orbit(0.45, -0.1, 0.8);
    const edited = lens.position.clone();
    lens.position.set(80, 45, -50);
    expect(build.open(landscape)).toBe('unchanged');
    expect(lens.position.distanceTo(edited)).toBeCloseTo(0);
    expect(build.open(workshop)).toBe('fresh');
    build.snap('Top');
    build.pan(30, 0, 600);
    build.orbit(0, 0, 1.4);
    const top = build.camera.position.clone();
    expect(build.open(landscape)).toBe('restored');
    expect(lens.position.distanceTo(edited)).toBeCloseTo(0);
    const reload = new BuildCamera(perspective(1), session);
    expect(reload.open(workshop)).toBe('restored');
    expect(reload.view).toBe('Top');
    expect(reload.camera.position.distanceTo(top)).toBeCloseTo(0);
    expect(coverage(reload.camera)).toBeCloseTo(0.5, 2);
    expect(reload.open({ ...workshop, room: 'other' })).toBe('fresh');
    expect(reload.open({ ...workshop, worldId: 'other' })).toBe('fresh');
    expect(reload.open({ ...workshop, item: { ...item, id: 'other' } })).toBe('fresh');
});

it('reloads directly at the snap destination even if the animation did not finish', () => {
    const session = tab();
    const build = new BuildCamera(perspective(1), session);
    build.open(workshop);
    build.snap('Bottom', 0);
    build.flush();
    const reload = new BuildCamera(perspective(1), session);
    expect(reload.open(workshop)).toBe('restored');
    expect(reload.view).toBe('Bottom');
    expect(reload.angles.elevation).toBeCloseTo(-Math.PI / 2);
});

it('settles a partial reveal on replacement and never saves its flattened view as 3D', () => {
    const session = tab();
    const build = new BuildCamera(perspective(1), session);
    build.open(workshop);
    const destination = build.camera.position.clone();
    build.reveal(0.3);
    build.flush();
    const reload = new BuildCamera(perspective(1), session);
    expect(reload.open(workshop)).toBe('restored');
    expect(reload.camera.position.distanceTo(destination)).toBeCloseTo(0);
});

it('keeps the center of a one-block object in view on raised terrain after edits and reload', () => {
    const session = tab();
    const build = new BuildCamera(perspective(1), session);
    const dot = { ...item, sketch: { ...item.sketch, depth: 1, grid: item.sketch.grid.map((_, i) => Number(i === 3711)) } };
    const scene = { ...workshop, mode: 'Build' as const, item: dot, floor: 11 };
    build.open(scene);
    build.snap('Front');
    expect(build.center.y).toBeCloseTo(11.05);
    const corner = new THREE.Vector3(item.x - 0.05, 11.1, item.z).project(build.camera);
    expect(corner.x).toBeCloseTo(0.7);
    expect(corner.y).toBeCloseTo(0.7);
    const changed = { ...scene, item: { ...item, turns: 1 }, floor: 4 };
    build.open(changed);
    expect(build.center.y).toBeCloseTo(4.6);
    expect(build.view).toBe('Left');
    const reload = new BuildCamera(perspective(1), session);
    reload.open(changed);
    expect(reload.view).toBe('Left');
    expect(reload.center.y).toBeCloseTo(4.6);
});

it('uses a fresh view for malformed storage and keeps navigation working without storage access', () => {
    const build = new BuildCamera(perspective(1), {
        getItem: () => '{"view":"Bottom","yaw":1}',
        setItem: () => {
            throw new Error('Quota exceeded');
        }
    });
    expect(build.open(workshop)).toBe('fresh');
    build.snap('Front');
    build.open({ worldId: world.id, mode: 'Build' });
    expect(build.open(workshop)).toBe('restored');
    expect(build.view).toBe('Front');
});

it('keeps the closest block in front of the near clip plane at maximum perspective zoom', () => {
    const build = new BuildCamera(perspective(1.8));
    build.open(workshop);
    build.orbit(0, 0, 0.01);
    const corner = new THREE.Vector3(item.x + 1.6, 1.2, item.z + 0.2);
    expect(corner.applyMatrix4(build.camera.matrixWorldInverse).z).toBeLessThan(-nearClip);
    const before = build.camera.position.clone();
    build.orbit(0, 0, 1.4);
    expect(build.camera.position.distanceTo(before)).toBeGreaterThan(0);
});

it('preserves the original Build view before selection, then fits the entire map after resize', () => {
    const lens = perspective(1);
    const build = new BuildCamera(lens);
    build.open({ worldId: 'bay', mode: 'Build' });
    expect(build.center.toArray()).toEqual([0, 0, 3]);
    expect(lens.position.distanceTo(build.center)).toBeCloseTo(15);
    build.focus(undefined);
    lens.aspect = 0.35;
    lens.updateProjectionMatrix();
    build.resize();
    for (const x of [-18, 18]) {
        for (const z of [-42, 18]) {
            const point = new THREE.Vector3(x, 0, z).project(lens);
            expect(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z))).toBeLessThan(1);
        }
    }
});

it.each([true, false])('keeps the placement overview local after rotation (cove %s)', (cove) => {
    const lens = perspective(1.8);
    const build = new BuildCamera(lens);
    const pending = cove ? item : { ...item, x: 740, z: -420 };
    build.open({ worldId: world.id, mode: 'Build', purpose: 'placement', item: pending, floor: cove ? 0 : 12, cove });
    build.focus(undefined);
    for (const aspect of [1.8, .45]) {
        lens.aspect = aspect;
        lens.updateProjectionMatrix();
        build.resize();
        expect(build.center.toArray()).toEqual(cove ? [0, 0, -12] : [740, 12, -420]);
        const nearby = build.center.clone();
        nearby.x += 15;
        nearby.z += 15;
        nearby.project(lens);
        expect(Math.max(Math.abs(nearby.x), Math.abs(nearby.y), Math.abs(nearby.z))).toBeLessThan(1);
        expect(lens.position.distanceTo(build.center)).toBeLessThan(120);
    }
});

it('frames the entire group when placing, rotating, resizing and refocusing on a phone', () => {
    const build = new BuildCamera(perspective(.65), tab());
    const placements = [
        { turns: 0, scale: 1, x: 12, z: 4, halfWidth: 1.6, halfDepth: .2 },
        { turns: 1, scale: .5, x: 2, z: -1, halfWidth: .1, halfDepth: .8 }
    ];
    for (const { turns, scale, x, z, halfWidth, halfDepth } of placements) {
        const anchor = { ...item, turns, scale };
        const other = { ...anchor, id: 'other', x, z };
        build.open({ worldId: world.id, mode: 'Build', purpose: 'placement', item: anchor, companions: [{ item: other, floor: 3 }] });
        function expectGroupInView() {
            for (const [member, height] of [[anchor, 0], [other, 4]] as const) {
                for (const sign of [-1, 1]) {
                    const point = new THREE.Vector3(member.x + halfWidth * sign, height, member.z + halfDepth * sign)
                        .project(build.camera);
                    expect(Math.abs(point.x)).toBeLessThan(1);
                    expect(Math.abs(point.y)).toBeLessThan(1);
                }
            }
        }
        expectGroupInView();
        build.focus(anchor);
        expectGroupInView();
    }
});

it('returns from side and overhead placement inspections to the previous angle after editing', () => {
    const session = tab();
    const placement = { ...workshop, mode: 'Build', purpose: 'placement' } as const;
    const live = new BuildCamera(perspective(.65), session);
    live.open(placement);
    live.orbit(.81, .17, 1.7);
    live.pan(40, 12, 600);
    const original = live.camera.position.clone();
    const angles = live.angles;
    live.snap('Top');
    live.snap('Right');
    live.open(workshop);
    live.orbit(.7, .4, .35);

    const resumed = new BuildCamera(perspective(.65), session);
    resumed.open({ ...placement, item: { ...item, x: item.x + 2 } });
    expect(resumed.view).toBe('Right');
    resumed.snap('3D', 0);
    resumed.snap('3D', .5);
    resumed.snap('3D', 1);
    expect(resumed.angles).toEqual(angles);
    expect(resumed.camera.position.distanceTo(original.add(new THREE.Vector3(2, 0, 0)))).toBeLessThan(1e-8);
    resumed.open({ ...placement, item: { ...item, id: 'other' } });
    expect(resumed.angles).not.toEqual(angles);
});

it.each(['View', 'Top'])('keeps a fixed terrain point under the pointer while aiming from %s', (view) => {
    const lens = perspective(1);
    const build = new BuildCamera(lens);
    const workspace = { worldId: 'terrain', mode: 'Build', purpose: 'placement', item } as const;
    build.open(workspace);
    if (view === 'View') {
        build.focus(undefined);
    }
    else {
        build.snap('Top');
    }
    const ray = new THREE.Raycaster();
    const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0));
    function aim() {
        build.releaseFrame();
        ray.setFromCamera(new THREE.Vector2(view === 'View' ? .2 : -.2, 0), build.camera);
        const point = ray.ray.intersectPlane(ground, new THREE.Vector3())!;
        build.open({ ...workspace, item: { ...item, x: point.x, z: point.z } });
        return point;
    }
    const first = aim();
    expect(first.x).toBeGreaterThan(item.x);
    expect(aim().distanceTo(first)).toBeCloseTo(0);
    build.focus({ ...item, x: first.x, z: first.z });
    expect(build.center.x).toBeCloseTo(first.x);
    expect(build.center.z).toBeCloseTo(first.z);
});

it.each(
    [
        ['Top', 'Water', 7.6, -3.41],
        ['Right', 'Air', 7.5, 4]
    ] as const
)('keeps the cove %s view while recovering an offscreen %s spot', (view, surface, z, floor) => {
    const trout = { ...createObject(world, 'trout', { x: 0, z }), sketch: createTrout() };
    const workspace = { worldId: world.id, mode: 'Build', purpose: 'placement', cove: true } as const;
    const build = new BuildCamera(perspective(1));
    build.open({ ...workspace, item: trout });
    build.snap(view);
    build.orbit(0, 0, 1.1);
    const lens = build.camera.projectionMatrix.clone();
    const center = build.center.clone();
    build.releaseFrame();
    const pending = surface === 'Water' ? { ...trout, x: .1 } : trout;
    build.open({ ...workspace, item: pending });
    expect(build.center).toEqual(center);
    const spot = findSpot(world, { pending }, surface);
    if (typeof spot === 'string') {
        throw Error(spot);
    }
    build.open({ ...workspace, item: spot, floor });
    expect(build.view).toBe(view);
    expect(build.camera.projectionMatrix).toEqual(lens);
    const size = computeSize(computeVolume(trout.sketch));
    for (const y of [floor, floor + size.height]) {
        const point = new THREE.Vector3(spot.x, y, spot.z).project(build.camera);
        expect(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z))).toBeLessThan(1);
    }
});

it('keeps the doorway clear of Archipelago pines after Move here and Focus, preserving manual orbit', () => {
    const terrain = starterTerrain('Archipelago');
    const house = {
        ...item,
        x: 10,
        z: -12,
        sketch: { ...item.sketch, depth: 6, grid: item.sketch.grid.map((_, i) => Number(i % 64 < 26 && i < 27 * 64)) }
    };
    const home = { worldId: 'islands', mode: 'Build' as const, terrain, item: house, floor: 1 };
    const moved = { ...home, item: { ...house, x: 9.3, z: .5 }, floor: 0 };
    const build = new BuildCamera(perspective(390 / 692), tab());
    function expectClearDoor() {
        const door = new THREE.Vector3(moved.item.x, .5, moved.item.z);
        for (let step = 1; step <= 100; step++) {
            const cell = door.clone().lerp(build.camera.position, step / 100).floor();
            expect(terrainCell(terrain, cell)).toBe('Air');
        }
    }
    build.open(home);
    build.open({ ...home, purpose: 'placement' });
    expect(build.open(moved)).toBe('restored');
    expectClearDoor();
    build.orbit(.2, .1, .85);
    const manual = build.camera.position.clone();
    build.open({ ...moved, purpose: 'placement' });
    build.open(moved);
    expect(build.camera.position.distanceTo(manual)).toBeLessThan(1e-8);
    build.focus(moved.item);
    expectClearDoor();
});

it.each(['opening', 'refocusing'])('shows the creation past the Archipelago pines when %s placement', (action) => {
    const terrain = starterTerrain('Archipelago');
    const pending = { ...item, x: 0, z: 7.6 };
    const build = new BuildCamera(perspective(390 / 634));
    build.open({ worldId: 'islands', mode: 'Build', purpose: 'placement', item: pending, terrain });
    if (action === 'refocusing') {
        build.focus(undefined);
        build.focus(pending);
    }
    const subject = new THREE.Vector3(0, .6, 7.6);
    const camera = build.camera;
    for (let step = 1; step <= 100; step++) {
        const cell = subject.clone().lerp(camera.position, step / 100).floor();
        expect(terrainCell(terrain, cell)).toBe('Air');
    }
    for (const x of [-3, 3]) {
        const grass = new THREE.Vector3(x, 0, pending.z).project(camera);
        expect(Math.max(Math.abs(grass.x), Math.abs(grass.y))).toBeLessThan(1);
    }
});

it.each(['3D', 'Top'])('keeps an adjusted spot in sight after tapping the edge of the %s placement view', (view) => {
    const build = new BuildCamera(perspective(568 / 1128));
    const workspace = { worldId: 'islands', mode: 'Build', purpose: 'placement', item } as const;
    build.open(workspace);
    if (view === 'Top') {
        build.snap('Top');
    }
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(.6, -.9), build.camera);
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0)), new THREE.Vector3())!;
    const edge = { ...item, x: hit.x, z: hit.z };
    build.releaseFrame();
    build.open({ ...workspace, item: edge });
    expect(hit.clone().project(build.camera).y).toBeCloseTo(-.9);
    const angle = build.angles;
    const nearby = { ...edge, z: edge.z + (view === 'Top' ? -6 : 6) };
    build.open({ ...workspace, item: nearby });
    const point = new THREE.Vector3(nearby.x, .6, nearby.z).project(build.camera);
    expect(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z))).toBeLessThan(1);
    expect(build.angles).toEqual(angle);
});

it('shows the illustrated side of a walking trout past the trees before and after Move here', () => {
    const terrain = starterTerrain('Archipelago');
    const original = createObject(world, 'trout', { x: 8.5, z: 5.5 });
    const walker = proposePower({ ...world, terrain }, { ...original, sketch: createTrout() }, 'Walk');
    if (typeof walker === 'string') {
        throw Error(walker);
    }
    const lens = perspective(390 / 630);
    const build = new BuildCamera(lens);
    const home = { worldId: world.id, mode: 'Build' as const, item: walker, floor: groundLevel(terrain, walker), terrain };
    function expectClearFlank() {
        const sight = build.camera.getWorldDirection(new THREE.Vector3());
        expect(Math.abs(sight.z)).toBeGreaterThan(Math.abs(sight.x));
        for (let step = 1; step <= 100; step++) {
            const cell = build.center.clone().lerp(build.camera.position, step / 100).floor();
            expect(terrainCell(terrain, cell)).toBe('Air');
        }
    }
    build.open({ ...home, purpose: 'placement' });
    expectClearFlank();
    lens.aspect = 390 / 692;
    build.open(home);
    expectClearFlank();
});
