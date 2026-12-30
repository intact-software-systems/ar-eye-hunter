import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { expect, it } from 'vitest';

import { travelParts } from '../../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { createClip } from '../../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { FacePreview } from '../../../../../apps/fjordfall/src/scene/face/face-preview.ts';
import { motionPreview } from '../../../../../apps/fjordfall/src/swimming/motion-picker.tsx';
import {
    createObject,
    createWorld,
    type FaceDesign
} from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { parseRigidModel, ThreeRigidModels } from '../../../../game-assets/three/three-rigid-models.ts';

const world = createWorld('bay');
const faceDesign: FaceDesign = { version: 1, face: 5, style: 'Pair', personality: 'Curious', tint: 0xe14534, flip: false };
const drawing = { ...createObject(world, 'dot', { x: 0, z: 0 }), sketch: { ...world.sketch, depth: 1, overrides: { 0: 1 } }, faceDesign };
const level = { file: 'eye.glb', bytes: 49152, textureBytes: 0, textureSize: 0, heightMetres: 1, clipSeconds: {} };
const source = new URL('../../../../../assets/3d/pebble-eye/pebble-eye.glb', import.meta.url);
const models = new ThreeRigidModels({
    files: { 'pebble-eye': [level] },
    baseUrl: '/',
    parse: parseRigidModel,
    fetch: async () => new Response(Uint8Array.from(await readFile(source)))
});

it('tracks approaching visitors with both irises and pupils, relaxing on departure even in Low detail art', async () => {
    const material = new THREE.MeshLambertMaterial();
    for (const personality of ['Curious', 'Shy'] as const) {
        const entry = new CreationMesh({ ...drawing, faceDesign: { ...faceDesign, personality } }, material);
        try {
            entry.build();
            const face = entry.face!;
            const near = { x: 1, y: .05, z: 1 };
            face.look(near, 152, true);
            await face.load(models, () => {});
            expect(new THREE.Box3().setFromObject(face.root, true).getSize(new THREE.Vector3()).y).toBeGreaterThan(.024);
            const irises = entry.root.getObjectsByProperty('name', 'Iris');
            expect(irises).toHaveLength(2);
            const pupil = entry.root.getObjectByName('Pupil')!;
            const iris = irises[0];
            const porcelain = entry.root.getObjectByName('Porcelain');
            if (!(iris instanceof THREE.Mesh) || !(porcelain instanceof THREE.Mesh)) {
                throw new Error('Missing enamel');
            }
            expect(iris.material.color.getHex()).toBe(faceDesign.tint);
            expect(porcelain.material.color.getHex()).toBe(0xffffff);
            const sign = personality === 'Curious' ? 1 : -1;
            expect(iris.position.x * sign).toBeGreaterThan(.07);
            expect(irises[1].position.x).toBeCloseTo(iris.position.x);
            expect(pupil.position.x).toBeCloseTo(iris.position.x);
            face.look({ ...near, z: 12 }, 60, false);
            expect(pupil.position.x).toBeCloseTo(0);
            face.look({ ...near, x: -1 }, 100, true);
            expect(pupil.position.x * sign).toBeLessThan(-.07);
            const still = new THREE.Box3().setFromObject(entry.root, true);
            face.look({ ...near, x: -1 }, 215, true);
            expect(new THREE.Box3().setFromObject(entry.root, true)).toEqual(still);
        }
        finally {
            entry.dispose();
        }
    }
    material.dispose();
});

it('follows a moving piece and whole Bob through a swimming morph and omits a covered support', () => {
    const part = {
        id: 'tail',
        name: 'Tail',
        blocks: [0, 64],
        pivot: 64,
        axis: 'y',
        travel: 1,
        light: '#ffffff',
        locked: false,
        hidden: false,
        ability: 'Automatic',
        clip: createClip('Swing', 'y', 1)
    } as const;
    const whole = { ...part, id: 'whole', whole: true as const, blocks: [], pivot: 66, clip: createClip('Bob', 'y', 2) };
    const item = {
        ...drawing,
        parts: [whole, part],
        scale: 2,
        sketch: { ...drawing.sketch, overrides: { 0: 1, 64: 1, 65: 1, 66: 1 } },
        swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] } as const
    };
    const pose = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput).poses[0];
    const material = new THREE.MeshLambertMaterial();
    const entry = new CreationMesh(item, material);
    const surface = entry.pieces.find(({ surface }) => surface.faces.includes(5))!.surface;
    for (const tick of [0, 15, 30, 45]) {
        entry.root.rotation.set(.2, tick / 20, .1);
        entry.play({ pose: { ...pose, yaw: pose.yaw + tick / 30 }, tick, reduced: false });
        const corner = surface.faces.indexOf(5) * 4;
        const vertex = (offset: number) => surface.mesh.localToWorld(surface.mesh.getVertexPosition(corner + offset, new THREE.Vector3()));
        const center = vertex(0).lerp(vertex(2), .5);
        const normal = vertex(1).sub(vertex(0)).cross(vertex(2).sub(vertex(0))).normalize();
        expect(entry.face!.root.getWorldPosition(new THREE.Vector3()).distanceTo(center)).toBeLessThan(.000001);
        expect(entry.face!.root.getWorldDirection(new THREE.Vector3()).dot(normal)).toBeCloseTo(1);
    }
    entry.dispose();
    const covered = new CreationMesh({ ...item, faceDesign: { ...faceDesign, face: 64 * 6 + 1 } }, material);
    expect(covered.face).toBeUndefined();
    covered.dispose();
    const hidden = new CreationMesh({ ...item, parts: [{ ...part, hidden: true }] }, material, {
        object: item.id,
        part: part.id,
        blocks: part.blocks,
        isolate: true,
        subtract: false,
        shape: 'Orbit'
    });
    expect(hidden.face).toBeUndefined();
    hidden.dispose();
    material.dispose();
});

it('keeps a tinted lid visible above the painted block, flips beneath and blinks only with motion enabled', () => {
    const material = new THREE.MeshLambertMaterial();
    for (const flip of [false, true]) {
        const entry = new CreationMesh({ ...drawing, faceDesign: { ...faceDesign, style: 'Lid', flip } }, material);
        entry.build();
        const face = entry.face!;
        const visitor = { x: 0, y: .05, z: 2 };
        face.look(visitor, 152, true);
        const bounds = new THREE.Box3().setFromObject(face.root, true);
        expect(bounds.max.y - bounds.min.y).toBeGreaterThan(.007);
        expect(bounds.getCenter(new THREE.Vector3()).y > .05).toBe(!flip);
        face.look(visitor, 152, false);
        expect(new THREE.Box3().setFromObject(face.root, true).getSize(new THREE.Vector3()).y).toBeGreaterThan(.09);
        entry.dispose();
    }
    material.dispose();
});

it('shows a blinking eye if art is unavailable and cancels pending reads when removed', async () => {
    const material = new THREE.MeshLambertMaterial();
    const entry = new CreationMesh({ ...drawing, faceDesign: { ...faceDesign, style: 'Eye' } }, material);
    entry.build();
    const face = entry.face!;
    const missing = new ThreeRigidModels({ files: {}, baseUrl: '/', parse: parseRigidModel, fetch: globalThis.fetch });
    await face.load(missing, () => {});
    const height = () => new THREE.Box3().setFromObject(face.root, true).getSize(new THREE.Vector3()).y;
    expect(height()).toBeGreaterThan(.07);
    face.look(undefined, 152, false);
    expect(height()).toBeLessThan(.01);
    let signal: AbortSignal | null | undefined;
    const pending = new ThreeRigidModels({
        files: { 'pebble-eye': [level] },
        baseUrl: '/',
        parse: parseRigidModel,
        fetch: async (_, init) => {
            signal = init?.signal;
            return new Response('', { status: 404 });
        }
    });
    const loaded = face.load(pending, () => {
        throw new Error('Redrew a removed creation');
    });
    entry.dispose();
    await loaded;
    expect(signal?.aborted).toBe(true);
    material.dispose();
});

it('keeps each Shy eye readable on the winged boot across Bob in the 328 by 320 phone preview', async () => {
    const grid = world.sketch.grid.map((_, i) => {
        const x = i % 64;
        const row = Math.floor(i / 64);
        return Number(x >= 15 && row >= 17 && row <= 45 && x <= (row >= 36 ? 49 : 32));
    });
    const boot = motionPreview({
        ...drawing,
        sketch: { ...world.sketch, grid, depth: 6 },
        travelDesign: { version: 1, wings: travelParts.wings },
        faceDesign: { ...faceDesign, personality: 'Shy', flip: true, face: (5 * 4096 + 28 * 64 + 31) * 6 + 5 }
    }, 'Bob').world.objects[0];
    const material = new THREE.MeshLambertMaterial();
    const entry = new CreationMesh(boot, material);
    entry.build();
    const camera = new THREE.PerspectiveCamera(58, 328 / 320, .025, 300);
    const preview = new FacePreview(entry, camera);
    await entry.face!.load(models, () => {});
    const porcelain = entry.root.getObjectsByProperty('name', 'Porcelain');
    expect(porcelain).toHaveLength(2);
    for (const seconds of [0, .25, .25, .25, .25]) {
        preview.advance(seconds, false);
        camera.updateMatrixWorld();
        entry.root.updateMatrixWorld(true);
        for (const white of porcelain) {
            const box = new THREE.Box3().setFromObject(white, true);
            const projected = box.applyMatrix4(camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse));
            const width = (projected.max.x - projected.min.x) * 164;
            expect(width).toBeGreaterThanOrEqual(14);
            expect(width).toBeLessThan(17.5);
        }
    }
    preview.dispose();
    entry.dispose();
    material.dispose();
});

it('keeps the authored gaze, pupil contrast and twin glints when the Blender lens loads', async () => {
    const material = new THREE.MeshLambertMaterial();
    const face = { ...faceDesign, style: 'Lens', gaze: 'Up', highlight: 'Twin', eyeDepth: 'Raised' } as const;
    const entry = new CreationMesh({ ...drawing, faceDesign: face }, material);
    try {
        entry.build();
        entry.face!.look(undefined, 0, true);
        await entry.face!.load(models, () => {});
        const iris = entry.root.getObjectByName('Iris')!;
        expect(iris.position.y).toBeCloseTo(.12);
        const pupil = entry.root.getObjectByName('Pupil');
        if (!(pupil instanceof THREE.Mesh)) {
            throw new Error('Missing pupil');
        }
        expect(pupil.position.y).toBeCloseTo(.12);
        expect(pupil.material).toBeInstanceOf(THREE.MeshBasicMaterial);
        entry.root.updateMatrixWorld(true);
        const front = new THREE.Box3().setFromObject(pupil, true).max.z;
        const glints = entry.root.getObjectsByProperty('name', 'Gleam');
        expect(glints).toHaveLength(2);
        for (const glint of glints) {
            expect(new THREE.Box3().setFromObject(glint, true).min.z).toBeGreaterThan(front);
        }
    }
    finally {
        entry.dispose();
        material.dispose();
    }
});
