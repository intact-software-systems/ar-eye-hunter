import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { expect, it } from 'vitest';
import { secretIslands } from '../../../../../../apps/fjordfall/src/home/secret-islands.ts';

import { createTrout } from '../../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createLandmark, fjordLandmarks } from '../../../../../../apps/fjordfall/src/scene/landscape/landmarks/fjord-landmarks.ts';
import { LandmarkSkyline } from '../../../../../../apps/fjordfall/src/scene/landscape/landmarks/landmark-skyline.ts';
import { editTerrain } from '../../../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { landscapes } from '../../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { starterTerrain } from '../../../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { parseRigidModel, ThreeRigidModels } from '../../../../../game-assets/three/three-rigid-models.ts';

const bytes = readFileSync(new URL('../../../../../../assets/3d/fjord-landmarks/fjord-landmarks.glb', import.meta.url));
const level = { file: 'landmarks.glb', bytes: bytes.length, heightMetres: 8.18, textureBytes: 0, textureSize: 0, clipSeconds: {} };
const models = new ThreeRigidModels({
    files: { 'fjord-landmarks': [level] },
    baseUrl: '',
    fetch: async () => new Response(bytes),
    parse: parseRigidModel
});
const camera = new THREE.Vector3(0, 1.6, 10);
const chunks = new Map([['-1,-1', { x: -16, z: -16 }], ['0,-1', { x: 0, z: -16 }]]);
const start = { camera, chunks, seconds: 0, level: 2, reduced: false };

it('presents a distinct silhouette behind each resident without occupying the approach or Blank world', async () => {
    const skyline = new LandmarkSkyline(models, () => {});
    const silhouettes = new Set<string>();
    for (const name of landscapes) {
        await skyline.open(starterTerrain(name));
        skyline.draw(start);
        const bounds = new THREE.Box3();
        const shapes: string[] = [];
        skyline.root.traverseVisible((node) => {
            if (node instanceof THREE.Mesh) {
                shapes.push(node.name);
                bounds.union(new THREE.Box3().setFromObject(node));
            }
        });
        if (name === 'Blank world') {
            expect(shapes.length).toBe(0);
            continue;
        }
        expect(shapes.length).toBeGreaterThan(1);
        expect(shapes.length).toBeLessThanOrEqual(8);
        expect(bounds.max.z).toBeLessThan(-2);
        expect(bounds.min.y).toBeGreaterThanOrEqual(-.01);
        silhouettes.add(shapes.sort().join(','));
    }
    expect(silhouettes.size).toBe(6);
    skyline.dispose();
});

it('assembles the shelf pieces with both axles fixed at the painted hubs', async () => {
    const lifetime = new AbortController();
    const { right } = await models.read('fjord-landmarks', 0, lifetime.signal);
    if (!right) {
        throw new Error('Missing landmark kit');
    }
    for (const name of Object.values(fjordLandmarks).flat()) {
        const assembly = createLandmark(right.root, name);
        expect(assembly, name).toBeDefined();
        if (name !== 'Windmill' && name !== 'Turbine') {
            continue;
        }
        const hub = name === 'Windmill' ? new THREE.Vector3(0, 4.2, 1.35) : new THREE.Vector3(0, 5.2, .6);
        const rotor = assembly?.rotor;
        if (!rotor) {
            throw new Error('Missing sails');
        }
        const point = rotor.children[0];
        const tip = hub.clone().add(new THREE.Vector3(0, 2, 0));
        expect(point.localToWorld(tip.clone()).distanceTo(tip)).toBeLessThan(.001);
        rotor.rotation.z = Math.PI / 2;
        expect(point.localToWorld(hub.clone()).distanceTo(hub)).toBeLessThan(.001);
        expect(point.localToWorld(tip.clone()).distanceTo(hub.add(new THREE.Vector3(-2, 0, 0)))).toBeLessThan(.001);
    }
    lifetime.abort();
});

function visibleMeshes(skyline: LandmarkSkyline) {
    skyline.root.updateMatrixWorld();
    const meshes: THREE.Mesh[] = [];
    skyline.root.traverseVisible((node) => {
        if (node instanceof THREE.Mesh) {
            meshes.push(node);
        }
    });
    return meshes;
}

it.each(['Grasslands', 'Sky Islands'] as const)('turns the %s rotor with play time and holds it still in Low or reduced motion', async (name) => {
    const skyline = new LandmarkSkyline(models, () => {});
    await skyline.open(starterTerrain(name));
    function pose(seconds: number, level: number, reduced: boolean) {
        skyline.draw({ camera, chunks, seconds, level, reduced });
        return visibleMeshes(skyline).map((mesh) => mesh.matrixWorld.toArray());
    }
    const noon = pose(0, 2, false);
    expect(pose(1, 2, false)).not.toEqual(noon);
    expect(pose(2, 2, false)).toEqual(pose(2, 2, false));
    expect(pose(6, 2, true)).toEqual(noon);
    expect(pose(9, 0, false)).toEqual(noon);
    expect(pose(4, 1, false)).toEqual(pose(4, 3, false));
    skyline.dispose();
});

it('yields to a local edit, a drawing or a visitor, then restores the view without replacing geometry', async () => {
    const skyline = new LandmarkSkyline(models, () => {});
    const terrain = starterTerrain('Grasslands');
    await skyline.open(terrain);
    skyline.draw(start);
    const initial = visibleMeshes(skyline);
    const mill = initial.find((mesh) => mesh.name === 'Windmill');
    if (!mill) {
        throw new Error('Windmill missing on arrival');
    }
    const center = mill.getWorldPosition(new THREE.Vector3());
    const cell = { x: Math.floor(center.x), y: 0, z: Math.floor(center.z) };
    const brush = { mode: 'Paint', radius: 0, material: 'Road' } as const;

    await skyline.open(editTerrain(terrain, cell, brush));
    skyline.draw(start);
    expect(visibleMeshes(skyline)).not.toContain(mill);
    expect(visibleMeshes(skyline).length).toBeGreaterThan(0);
    await skyline.open(editTerrain(terrain, { ...cell, x: 80 }, brush));
    skyline.draw(start);
    expect(visibleMeshes(skyline)).toContain(mill);
    skyline.reserve([{ ...createObject(createWorld('local'), 'drawing', center), sketch: createTrout() }]);
    skyline.draw(start);
    expect(visibleMeshes(skyline)).not.toContain(mill);
    skyline.reserve([]);
    skyline.draw({ ...start, camera: center });
    expect(visibleMeshes(skyline)).not.toContain(mill);
    skyline.draw({ ...start, chunks: new Map() });
    expect(visibleMeshes(skyline)).toHaveLength(0);
    skyline.draw(undefined);
    expect(visibleMeshes(skyline)).toHaveLength(0);
    skyline.draw(start);
    expect(visibleMeshes(skyline)).toEqual(initial);
    const ray = new THREE.Raycaster(camera, center.clone().sub(camera).normalize());
    expect(ray.intersectObject(skyline.root)).toHaveLength(0);
    skyline.dispose();
});

it('cannot attach after changing to Blank, losing a load or disposing the renderer', async () => {
    let refreshes = 0;
    const skyline = new LandmarkSkyline(models, () => {
        refreshes++;
    });
    const pending = skyline.open(starterTerrain('Fjordfall'));
    await skyline.open(starterTerrain('Blank world'));
    await pending;
    expect(visibleMeshes(skyline)).toHaveLength(0);
    const next = skyline.open(starterTerrain('Snowlands'));
    skyline.dispose();
    skyline.dispose();
    await next;
    expect(refreshes).toBe(0);
    expect(visibleMeshes(skyline)).toHaveLength(0);

    const missing = new ThreeRigidModels({
        files: { 'fjord-landmarks': [level] },
        baseUrl: '',
        fetch: async () => new Response(null, { status: 404 }),
        parse: parseRigidModel
    });
    const offline = new LandmarkSkyline(missing, () => {});
    await offline.open(starterTerrain('Grasslands'));
    offline.draw(start);
    expect(visibleMeshes(offline)).toHaveLength(0);
    offline.dispose();
});

it('fades windmill and sail shadow coverage with their paint on approach and departure', async () => {
    const skyline = new LandmarkSkyline(models, () => {});
    await skyline.open(starterTerrain('Grasslands'));
    skyline.draw(start);
    const mill = skyline.root.getObjectByName('Windmill');
    expect.assert(mill instanceof THREE.Mesh);
    const center = mill.getWorldPosition(new THREE.Vector3());
    const sails = skyline.root.getObjectByName('WindmillRotor');
    expect.assert(sails instanceof THREE.Mesh);
    const pending = new Set<THREE.MeshDepthMaterial>();
    for (const distance of [10, 4.9, 3.4, 27, 10]) {
        const eye = center.clone().add(new THREE.Vector3(0, 0, distance));
        skyline.draw({ ...start, camera: eye, reduced: true });
        for (const mesh of [mill, sails]) {
            expect(mesh.castShadow).toBe(true);
            const depth = mesh.customDepthMaterial;
            expect.assert(depth instanceof THREE.MeshDepthMaterial);
            expect(depth.depthPacking).toBe(THREE.RGBADepthPacking);
            expect(depth.opacity).toBe(mesh.material.opacity);
            if (distance === 3.4) {
                expect(depth.opacity).toBeLessThan(.01);
            }
            pending.add(depth);
        }
    }
    for (const depth of pending) {
        depth.addEventListener('dispose', () => pending.delete(depth));
    }
    await skyline.open(starterTerrain('Blank world'));
    expect(pending.size).toBe(0);
    skyline.dispose();
});

it.each([0, 2])('keeps the island lighthouse and boathouse visible on level %i', async (level) => {
    const skyline = new LandmarkSkyline(models, () => {});
    const world = secretIslands('visit');
    await skyline.open(world.terrain);
    skyline.reserve(world.objects);
    skyline.draw({ ...start, level });
    expect(visibleMeshes(skyline).map((mesh) => mesh.name)).toEqual(expect.arrayContaining(['Lighthouse', 'Boathouse']));
    skyline.dispose();
});
