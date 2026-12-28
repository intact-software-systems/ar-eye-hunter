import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { AREA } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { ResidentEncounter } from '../../../../../apps/fjordfall/src/scene/residents/resident-encounter.ts';
import { editTerrain } from '../../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { starterTerrain } from '../../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { parseRigidModel, ThreeRigidModels } from '../../../../game-assets/three/three-rigid-models.ts';

const terrain = starterTerrain('Fjordfall');
const world = { ...createWorld('test'), terrain };
const start = new SoloPlay(world).advance(0, idleInput);
const walk = { walker: { x: 0, z: 6.86 }, reduced: false, level: 1 };
const entries = new Map<string, CreationMesh>();
const level = { bytes: 147456, textureBytes: 0, textureSize: 0, heightMetres: 1, clipSeconds: {} };
function models(fetch: typeof globalThis.fetch) {
    return new ThreeRigidModels({
        files: { 'pip-kettle': [{ ...level, file: 'pip-kettle/pip-kettle.glb' }], 'pebble-eye': [{ ...level, file: 'pebble-eye/pebble-eye.glb' }] },
        baseUrl: '../../../../../assets/3d/',
        parse: parseRigidModel,
        fetch
    });
}
const art = models(async (url) => new Response(Uint8Array.from(await readFile(new URL(String(url), import.meta.url)))));

it('uses dry unedited ground and yields to moving, rotated, non-solid work', () => {
    const fish = { ...createObject(world, 'fish', { x: 1, z: -1 }), sketch: createTrout(), turns: 1, solid: false };
    const built = { ...world, objects: [fish] };
    const frame = new SoloPlay(built).advance(0, idleInput);
    const pip = new ResidentEncounter(built);
    pip.advance(frame, walk, entries);
    expect(pip.root.position.x).toBe(-1);
    pip.advance({ ...frame, poses: frame.poses.map((pose) => ({ ...pose, x: -1 })) }, walk, entries);
    expect(pip.root.visible && pip.root.position.x === -1).toBe(false);
    pip.dispose();

    const lake = editTerrain(terrain, { x: 1, z: 1, y: -1 }, { mode: 'Lake', radius: 0, material: 'Rock' });
    const edited = new ResidentEncounter({ ...world, terrain: lake });
    edited.advance(start, walk, entries);
    expect(edited.root.position.x).toBe(-1);
    edited.dispose();
    const blocked = editTerrain(terrain, { x: 0, z: 1, y: -1 }, { mode: 'Tree', radius: 3, material: 'Rock' });
    for (const ground of [blocked, starterTerrain('Blank world'), undefined]) {
        const omitted = new ResidentEncounter({ ...world, terrain: ground });
        omitted.advance(start, walk, entries);
        expect(omitted.root.visible).toBe(false);
        expect(omitted.near).toBe(false);
        omitted.dispose();
    }
});

it('reacts to the walker ahead of a chase camera, then settles and resets on departure', async () => {
    const pip = new ResidentEncounter(world);
    pip.advance(start, { ...walk, walker: start.camera }, entries);
    expect(pip.near).toBe(false);
    expect(pip.root.position.toArray()).toEqual([1, 0, 1]);
    pip.advance({ ...start, tick: 47 }, walk, entries);
    expect(pip.near).toBe(true);
    await pip.load(art, () => {});
    const lid = pip.root.getObjectByName('Lid')!;
    const boot = pip.root.getObjectByName('LeftBoot')!;
    const position = new THREE.Vector3();
    pip.advance({ ...start, tick: 60 }, walk, entries);
    expect(boot.getWorldPosition(position).y).toBeGreaterThan(.1);
    expect(lid.rotation.x).toBeLessThan(-.1);
    pip.advance({ ...start, tick: 200 }, walk, entries);
    expect(boot.getWorldPosition(position).y).toBeCloseTo(0);
    expect(lid.rotation.x).toBeCloseTo(0);
    pip.advance({ ...start, tick: 210 }, { ...walk, walker: start.camera }, entries);
    expect(pip.near).toBe(false);
    pip.advance({ ...start, tick: 225 }, walk, entries);
    pip.advance({ ...start, tick: 238 }, { ...walk, reduced: true }, entries);
    expect(boot.getWorldPosition(position).y).toBeCloseTo(0);
    expect(lid.rotation.x).toBeCloseTo(0);
    pip.dispose();
});

it('keeps the fallback on failed downloads and ignores arrivals after disposal', async () => {
    const pip = new ResidentEncounter(world);
    pip.advance(start, { ...walk, level: 0 }, entries);
    await pip.load(models(async () => new Response(null, { status: 404 })), () => {});
    expect(new THREE.Box3().setFromObject(pip.root).max.y).toBeGreaterThan(1);
    expect(pip.near).toBe(true);
    const scene = new THREE.Scene();
    scene.add(pip.root);
    const loading = pip.load(art, () => {
        throw new Error('redrew after disposal');
    });
    pip.dispose();
    await loading;
    expect(scene.children).toHaveLength(0);
});

it('exchanges a single glance with the nearby borrowed copy despite shy eyes facing away', async () => {
    const drawing = {
        ...createObject(world, 'dot', { x: 0, z: 2.7333 }),
        libraryVersion: 'mine',
        sketch: { ...world.sketch, grid: [1, ...world.sketch.grid.slice(1)] },
        faceDesign: { version: 1, face: (5 * AREA) * 6 + 5, style: 'Pair', personality: 'Shy', tint: 0xff32ac, flip: false } as const
    };
    const placed = { ...world, objects: [drawing] };
    const frame = new SoloPlay(placed).advance(0, idleInput);
    const material = new THREE.MeshLambertMaterial();
    const entry = new CreationMesh(drawing, material);
    entry.build();
    entry.root.position.set(0, 0, 2.7333);
    const objects = new Map([[drawing.id, entry]]);
    await entry.face!.load(art, () => {});
    const pupil = entry.root.getObjectByName('Pupil')!;
    for (const version of ['mine', 'other']) {
        const pip = new ResidentEncounter(placed, version);
        await pip.load(art, () => {});
        const eye = pip.root.getObjectByName('Pupil')!;
        entry.face!.look(frame.camera, 0, false);
        const resting = pupil.position.x;
        pip.advance(frame, walk, objects);
        if (version === 'mine') {
            expect(eye.position.x).toBeLessThan(-.03);
            expect(pupil.position.x).toBeGreaterThan(.03);
        }
        else {
            expect(pupil.position.x).toBe(resting);
        }
        for (const tick of [120, 320]) {
            entry.face!.look(frame.camera, tick, false);
            pip.advance({ ...frame, tick }, walk, objects);
            expect(pupil.position.x).toBe(resting);
            expect(eye.position.x).toBeGreaterThanOrEqual(0);
        }
        pip.advance({ ...frame, tick: 0 }, walk, objects);
        expect(pupil.position.x).toBe(resting);
        pip.dispose();
    }
    entry.dispose();
    material.dispose();
});

it('omits the encounter when a build obscures both approaches', () => {
    const wall = { ...createObject(world, 'wall', { x: 0, z: 5 }), sketch: createTrout(), scale: 3, solid: false };
    const built = { ...world, objects: [wall] };
    const frame = new SoloPlay(built).advance(0, idleInput);
    const pip = new ResidentEncounter(built);
    pip.advance(frame, walk, entries);
    expect(pip.root.visible).toBe(false);
    expect(pip.near).toBe(false);
    pip.dispose();
});

it('blinks while watching the butterfly and stays still for reduced motion', async () => {
    const pip = new ResidentEncounter(world);
    await pip.load(art, () => {});
    const eye = pip.root.getObjectByName('Porcelain')!;
    const size = new THREE.Vector3();
    const away = { ...walk, walker: start.camera };
    pip.advance(start, away, entries);
    const open = eye.getWorldScale(size).y;
    pip.advance({ ...start, tick: 152 }, away, entries);
    expect(eye.getWorldScale(size).y).toBeLessThan(open * .3);
    pip.advance({ ...start, tick: 152 }, { ...away, reduced: true }, entries);
    expect(eye.getWorldScale(size).y).toBeCloseTo(open);
    pip.dispose();
});
