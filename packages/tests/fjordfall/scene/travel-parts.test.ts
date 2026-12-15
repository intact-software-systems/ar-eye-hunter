import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
    expect,
    it,
    vi
} from 'vitest';

import { AbilityDemo } from '../../../../apps/fjordfall/src/abilities/ability-demo.ts';
import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { travelParts } from '../../../../apps/fjordfall/src/abilities/travel-parts.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation.ts';
import {
    idleInput,
    SoloPlay,
    type PlayFrame
} from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTestCourse } from '../../../../apps/fjordfall/src/play/test-course.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creation-mesh.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { parseRigidModel, ThreeRigidModels } from '../../../game-assets/three/three-rigid-models.ts';

const world = createWorld('cove');
const boot: WorldObject = {
    ...createObject(world, 'boot', { x: 0, z: 8 }),
    sketch: {
        ...world.sketch,
        depth: 3,
        grid: world.sketch.grid.map((_, i) => Number(i < 640 && (i % 64 < 3 || (i >= 512 && i % 64 < 17))))
    },
    abilities: { ...defaults, enabled: ['Drive', 'Fly'] },
    scale: 1.5,
    travelDesign: { version: 1, ...travelParts }
};

function models(fetch: typeof globalThis.fetch) {
    const level = { bytes: 40000, textureBytes: 0, textureSize: 0, heightMetres: 1, clipSeconds: {} };
    return new ThreeRigidModels({
        baseUrl: '',
        files: {
            'feather-wing': [{ ...level, file: 'feather-wing' }],
            'spoke-wheel': [{ ...level, file: 'spoke-wheel' }],
            'atlas-beacon': [{ ...level, file: 'atlas-beacon' }]
        },
        parse: parseRigidModel,
        fetch
    });
}

async function art(url: RequestInfo | URL) {
    const path = new URL('../../../../assets/3d/' + url + '/' + url + '.glb', import.meta.url);
    return new Response(Uint8Array.from(await readFile(path)));
}

function visible(creation: CreationMesh, tint: number) {
    const meshes: THREE.Mesh[] = [];
    creation.root.updateMatrixWorld(true);
    creation.root.traverseVisible((node) => {
        if (node instanceof THREE.Mesh && node.material.color?.getHex() === tint) {
            meshes.push(node);
        }
    });
    return meshes;
}

function bounds(mesh: THREE.Mesh) {
    return new THREE.Box3().setFromObject(mesh, true);
}

it('rolls the real wheels in proportion to signed metres and flaps symmetrically only in flight', async () => {
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh({ ...boot, forward: 1 }, material);
    try {
        const frame = new SoloPlay({ ...world, objects: [boot] }).advance(0, idleInput);
        const pose = frame.poses[0];
        const before = creation.drawingBounds();
        await creation.travel!.load(models(art), () => {});
        const wings = visible(creation, travelParts.wings.tint);
        const wheels = visible(creation, travelParts.wheels.tint);
        expect(wings).toHaveLength(2);
        expect(wheels).toHaveLength(4);
        expect(wings.concat(wheels).every((part) => part.material instanceof THREE.MeshStandardMaterial)).toBe(true);
        expect(creation.drawingBounds()).toEqual(before);
        const rest = bounds(wings[0]).max.y;
        const radius = bounds(wheels[0]).max.y / 2;
        const angle = (wheel: THREE.Mesh) => {
            const axis = new THREE.Vector3(1, 0, 0).transformDirection(wheel.matrixWorld);
            return Math.atan2(axis.y, axis.x);
        };
        for (const direction of [1, -1, 0]) {
            const travel = { flying: false, metres: direction * radius };
            creation.play({ ...pose, travel }, 50, false);
            creation.root.updateMatrixWorld(true);
            expect(bounds(wings[0]).max.y).toBeCloseTo(rest);
            for (const wheel of wheels) {
                expect(bounds(wheel).min.y).toBeCloseTo(0, 2);
                expect(angle(wheel)).toBeCloseTo(direction, 2);
            }
        }
        const flight = { ...pose, travel: { flying: true, metres: radius } };
        creation.play(flight, 10, false);
        creation.root.updateMatrixWorld(true);
        const peak = bounds(wings[0]).max.y;
        expect(peak).toBeGreaterThan(rest);
        expect(bounds(wings[1]).max.y).toBeCloseTo(peak);
        creation.play(flight, 21, false);
        creation.root.updateMatrixWorld(true);
        expect(bounds(wings[0]).max.y).not.toBeCloseTo(peak);
        creation.play(flight, 10, true);
        creation.root.updateMatrixWorld(true);
        expect(bounds(wings[0]).max.y).toBeCloseTo(rest);
        expect(angle(wheels[0])).toBeCloseTo(0);
        creation.play(pose, 10, false);
        creation.root.updateMatrixWorld(true);
        expect(bounds(wings[0]).max.y).toBeCloseTo(rest);
    }
    finally {
        creation.dispose();
        material.dispose();
    }
});

it('keeps distinct tinted markers on load failure and never fetches unknown parts or revisions', async () => {
    const material = new THREE.MeshLambertMaterial();
    const fetch = vi.fn(async () => new Response('', { status: 404 }));
    const bank = models(fetch);
    for (const identity of [{ asset: 'atlas-beacon' }, { revision: '9' }, {}]) {
        const wings = { ...travelParts.wings, ...identity, tint: 0xc83163 };
        const wheels = { ...travelParts.wheels, ...identity, tint: 0x329743 };
        const creation = new CreationMesh({ ...boot, travelDesign: { version: 1, wings, wheels } }, material);
        try {
            await creation.travel!.load(bank, () => {});
            expect(fetch).toHaveBeenCalledTimes('asset' in identity || 'revision' in identity ? 0 : 2);
            const wing = visible(creation, wings.tint)[0];
            const wheel = visible(creation, wheels.tint)[0];
            expect(bounds(wing).min.y).toBeGreaterThan(bounds(wheel).max.y);
            expect(bounds(wheel).min.y).toBeCloseTo(0);
        }
        finally {
            creation.dispose();
        }
    }
    material.dispose();
});

it('cancels both pending loads when the drawing is replaced and never redraws a stale model', async () => {
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(boot, material);
    const signals: AbortSignal[] = [];
    const request = Promise.withResolvers<Response>();
    const redraw = vi.fn();
    const pending = creation.travel!.load(
        models(async (_, init) => {
            signals.push(init!.signal!);
            return request.promise;
        }),
        redraw
    );
    creation.dispose();
    creation.dispose();
    request.resolve(new Response('', { status: 404 }));
    await pending;
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    expect(redraw).not.toHaveBeenCalled();
    material.dispose();
});

function extent(creation: CreationMesh, frame: PlayFrame, aspect: number) {
    const camera = new THREE.PerspectiveCamera(58, aspect, .025, 300);
    const { x, y, z, pitch, yaw } = frame.camera;
    camera.position.set(x, y, z);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
    const pose = frame.poses.find((p) => p.id === boot.id)!;
    creation.root.position.set(pose.x, pose.y, pose.z);
    creation.root.rotation.y = pose.yaw;
    creation.play(pose, frame.tick, false);
    creation.root.updateMatrixWorld(true);
    let largest = 0;
    creation.root.traverseVisible((mesh) => {
        if (mesh instanceof THREE.Mesh) {
            for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
                const vertex = mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld).project(camera);
                largest = Math.max(largest, Math.abs(vertex.x), Math.abs(vertex.y));
            }
        }
    });
    return largest;
}

it('frames a crooked boot in a phone viewport through each forward setting in the demo and chase camera', async () => {
    const aspect = 390 / 844;
    const bank = models(art);
    const material = new THREE.MeshLambertMaterial();
    for (const forward of [0, 1, 2, 3]) {
        const item = { ...boot, forward };
        const creation = new CreationMesh(item, material);
        try {
            await creation.travel!.load(bank, () => {});
            const demo = new AbilityDemo(world, item, 'Fly');
            const play = new SoloPlay(createTestCourse(world, item), item.id, { mode: 'workshop' });
            for (let i = 0; i < 12; i++) {
                const frame = play.advance(1 / 15, { ...idleInput, aspect, lift: 1 });
                expect(extent(creation, frame, aspect)).toBeLessThan(1);
                expect(extent(creation, demo.advance(.1, aspect), aspect)).toBeLessThan(1);
            }
        }
        finally {
            creation.dispose();
        }
    }
    material.dispose();
});

it('keeps even a half-scale single block outside first-person hiding range in the preview', () => {
    const sketch = { ...world.sketch, depth: 1, overrides: { 4000: 2 } };
    const demo = new AbilityDemo(world, { ...boot, sketch, scale: .5 }, 'Drive');
    const frame = demo.advance(0, 2);
    const pose = frame.poses.find((p) => p.id === boot.id)!;
    expect(Math.hypot(frame.camera.x - pose.x, frame.camera.z - pose.z)).toBeGreaterThan(.2);
});

it('keeps a sparse frame and its mounts together through an off-centre whole-model pivot', async () => {
    const sketch = { ...world.sketch, depth: 1, overrides: { 0: 2, 63: 3, 4032: 2, 4095: 3 } };
    const whole = {
        whole: true,
        id: 'body',
        name: 'Body',
        blocks: [],
        locked: false,
        hidden: false,
        pivot: 0,
        axis: 'y',
        travel: 1,
        light: '#ffffff',
        ability: 'Automatic',
        clip: createClip('Swing', 'y', 1)
    } as const;
    const item = { ...boot, sketch, parts: [whole], scale: 2, forward: 1 };
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(item, material);
    const bank = models(art);
    try {
        const pose = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput).poses[0];
        await creation.travel!.load(bank, () => {});
        const wings = visible(creation, travelParts.wings.tint);
        const wheels = visible(creation, travelParts.wheels.tint);
        expect(wheels.length).toBeGreaterThan(0);
        const before = creation.drawingBounds();
        const left = wings.find((mesh) => bounds(mesh).max.z < 0)!;
        const right = wings.find((mesh) => bounds(mesh).min.z > 0)!;
        expect(bounds(left).max.z).toBeCloseTo(before.min.z, 1);
        expect(bounds(right).min.z).toBeCloseTo(before.max.z, 1);
        const pivot = new THREE.Vector3(-6.3, 12.7, 0);
        const initial = wings.concat(wheels).map((mesh) => mesh.getWorldPosition(new THREE.Vector3()));
        creation.play(pose, 15, false);
        creation.root.updateMatrixWorld(true);
        for (const [i, mesh] of wings.concat(wheels).entries()) {
            const expected = initial[i].sub(pivot).applyEuler(new THREE.Euler(0, Math.PI / 3, 0)).add(pivot);
            expect(mesh.getWorldPosition(new THREE.Vector3()).distanceTo(expected)).toBeLessThan(1e-5);
        }
    }
    finally {
        creation.dispose();
        material.dispose();
    }
});

it('bridges a hole to occupied blocks as a hand-animated piece rises', () => {
    const sketch = { ...world.sketch, depth: 1, overrides: { 0: 2, 10: 3 } };
    const part = {
        id: 'bar',
        name: 'Bar',
        blocks: [0, 10],
        locked: false,
        hidden: false,
        pivot: 0,
        axis: 'y',
        travel: 10,
        light: '#ffffff',
        ability: 'Automatic',
        clip: createClip('Bob', 'y', 10)
    } as const;
    const item = { ...boot, sketch, parts: [part], scale: 1, forward: 1 };
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(item, material);
    try {
        const pose = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput).poses[0];
        creation.play(pose, 30, false);
        const body = creation.drawingBounds();
        expect(body.min.y).toBeCloseTo(1);
        const mounts: THREE.Box3[] = [];
        creation.travel!.root.traverseVisible((mesh) => {
            if (mesh instanceof THREE.Mesh) {
                mounts.push(bounds(mesh));
            }
        });
        for (const part of [...visible(creation, travelParts.wings.tint), ...visible(creation, travelParts.wheels.tint)]) {
            const attached = mounts.some((link) => link.intersectsBox(bounds(part)) && link.intersectsBox(body) && (link.min.x <= -.45 || link.max.x >= .45));
            expect(attached).toBe(true);
        }
    }
    finally {
        creation.dispose();
        material.dispose();
    }
});

it('updates paused art on arrival and frees its shared geometry only after the last drawing closes', async () => {
    const bank = models(art);
    const material = new THREE.MeshLambertMaterial();
    const first = new CreationMesh(boot, material);
    const second = new CreationMesh(boot, material);
    const displayed = new Set<number>();
    function redraw() {
        for (const { tint } of Object.values(travelParts)) {
            if (visible(first, tint).some((mesh) => mesh.material instanceof THREE.MeshStandardMaterial)) {
                displayed.add(tint);
            }
        }
    }
    try {
        await Promise.all([first.travel!.load(bank, redraw), second.travel!.load(bank, () => {})]);
        expect(displayed).toEqual(new Set([travelParts.wings.tint, travelParts.wheels.tint]));
        const wing = visible(first, travelParts.wings.tint)[0];
        const released = vi.fn();
        wing.geometry.addEventListener('dispose', released);
        first.dispose();
        await Promise.resolve();
        expect(released).not.toHaveBeenCalled();
        expect(visible(second, travelParts.wings.tint)[0].geometry).toBe(wing.geometry);
        second.dispose();
        await Promise.resolve();
        expect(released).toHaveBeenCalledTimes(1);
    }
    finally {
        first.dispose();
        second.dispose();
        material.dispose();
    }
});
