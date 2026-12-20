import * as THREE from 'three';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { nearClip, verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { BuildCamera } from '../../../../apps/fjordfall/src/scene/camera/build-camera.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { finishMotion, revealDrawing } from '../../../../apps/fjordfall/src/scene/editing/stage-editor.ts';
import { Workshop } from '../../../../apps/fjordfall/src/scene/editing/workshop.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

beforeEach(() => {
    const gradient = () => ({ addColorStop() {} });
    const canvas = { getContext: () => ({ createLinearGradient: gradient, createRadialGradient: gradient, fillRect() {} }) };
    vi.stubGlobal('document', { createElement: () => canvas });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it.each([
    { columns: 64, rows: 20, aspect: 3, turns: 0, scale: 1 },
    { columns: 64, rows: 1, aspect: 4, turns: 1, scale: 1.5 },
    { columns: 10, rows: 64, aspect: .45, turns: 3, scale: .5 }
])('keeps the rising $columns × $rows drawing in frame and lands at its placed pose', ({ columns, rows, aspect, turns, scale }) => {
    const world = createWorld('bay');
    const grid = world.sketch.grid.map((_, i) => Number(i % 64 < columns && i < 64 * rows));
    const item = {
        ...createObject(world, 'boat', { x: 2, z: 4 }),
        turns,
        scale,
        sketch: { ...world.sketch, depth: 6, grid }
    };
    const mesh = new THREE.Group();
    mesh.position.set(item.x, 0, item.z);
    mesh.rotation.y = turns * Math.PI / 2;
    mesh.scale.setScalar(scale);
    const pose = mesh.clone();
    const workshop = new Workshop();
    workshop.frame(item);
    const build = new BuildCamera(new THREE.PerspectiveCamera(verticalFovDegrees, aspect, nearClip, 300));
    build.focus(item);
    workshop.reveal(mesh, 0);
    expect(mesh.position.y).toBe(0);
    expect(mesh.scale.z).toBeLessThan(.05);
    for (const progress of [.5, .1, .25, .6, .75, .9]) {
        workshop.reveal(mesh, progress);
        build.reveal(progress);
        expect(mesh.position.y).toBeGreaterThan(0);
        expect(mesh.scale.z).toBeGreaterThan(.015);
        expect(mesh.scale.z).toBeLessThan(scale);
        for (const x of [columns / 20, -columns / 20]) {
            for (const y of [rows / 10, 0]) {
                for (const z of [.3, -.3]) {
                    const point = mesh.localToWorld(new THREE.Vector3(x, y, z)).project(build.camera);
                    expect(Math.abs(point.y)).toBeLessThan(1);
                    expect(Math.abs(point.x)).toBeLessThan(1);
                }
            }
        }
        workshop.reveal(mesh, 1);
        expect(mesh.position).toEqual(pose.position);
        expect(mesh.scale).toEqual(pose.scale);
        expect(mesh.quaternion.toArray()).toEqual(pose.quaternion.toArray());
    }
});

function trackAnimationFrames() {
    const pending = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        pending.set(++id, callback);
        return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (key: number) => pending.delete(key));
    return pending;
}

it('leaves no frame that can undo an interrupted replay at a fractional start time', () => {
    const pending = trackAnimationFrames();
    vi.spyOn(performance, 'now').mockReturnValue(3500.4);

    const world = createWorld('bay');
    const item = createObject(world, 'boat', { x: 2, z: 4 });
    const creation = new CreationMesh(item, new THREE.MeshLambertMaterial());
    const workshop = new Workshop();
    workshop.frame(item);
    const scene = new THREE.Scene();
    scene.background = workshop.sky;
    const build = new BuildCamera(new THREE.PerspectiveCamera(verticalFovDegrees, 3, nearClip, 300));
    build.focus(item);
    const stage = {
        workshop,
        scene,
        build,
        objects: new Map([[item.id, creation]]),
        disposed: false,
        reducedMotion: { matches: false },
        animation: 0,
        draw() {}
    };

    revealDrawing(stage, item.id, 'replay');
    expect(creation.root.scale.z).toBeLessThan(creation.root.scale.x);
    finishMotion(stage);
    for (const callback of [...pending.values()]) {
        callback(3600);
    }
    expect(creation.root.scale.z).toBe(creation.root.scale.x);
    expect(pending.size).toBe(0);
});

it('keeps a faint precision grid and rear fill local to the workshop without another shadow pass', () => {
    const workshop = new Workshop();
    const grid = workshop.floor.children.find((child) => child instanceof THREE.GridHelper);
    expect(grid?.material.transparent).toBe(true);
    expect(grid?.material.opacity).toBeGreaterThan(0);
    expect(grid?.material.opacity).toBeLessThan(.5);
    const fill = workshop.children.find((child) => child instanceof THREE.HemisphereLight);
    expect(fill?.castShadow).toBe(false);
    expect(fill?.position.z).toBeLessThan(0);
});

it('shows the full three-quarter pose immediately under reduced motion and still allows manual orbit', () => {
    const pending = trackAnimationFrames();
    const item = createObject(createWorld('bay'), 'boat', { x: 2, z: 4 });
    const creation = new CreationMesh(item, new THREE.MeshLambertMaterial());
    const workshop = new Workshop();
    workshop.frame(item);
    const scene = new THREE.Scene();
    scene.background = workshop.sky;
    const build = new BuildCamera(new THREE.PerspectiveCamera(verticalFovDegrees, .45, nearClip, 300));
    build.focus(item);
    build.reveal(0);
    const start = build.angles;
    revealDrawing(
        {
            workshop,
            scene,
            build,
            objects: new Map([[item.id, creation]]),
            disposed: false,
            reducedMotion: { matches: true },
            animation: 0,
            draw() {}
        },
        item.id,
        'fresh'
    );
    expect(pending.size).toBe(0);
    expect(creation.root.scale.z).toBe(creation.root.scale.x);
    const pose = build.angles;
    expect(pose.elevation).toBeGreaterThan(start.elevation);
    expect(pose.yaw).not.toBeCloseTo(start.yaw);
    build.orbit(-.2, 0, 1);
    expect(build.angles.yaw).not.toBeCloseTo(pose.yaw);
});
