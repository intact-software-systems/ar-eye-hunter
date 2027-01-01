import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { Daylight } from '../../../../../../apps/fjordfall/src/scene/landscape/daylight.ts';
import { Meadow, MeadowBatch } from '../../../../../../apps/fjordfall/src/scene/landscape/meadow/meadow.ts';
import { TerrainMesh } from '../../../../../../apps/fjordfall/src/scene/landscape/terrain-mesh.ts';
import { editTerrain } from '../../../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { createTerrain, type Terrain } from '../../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { starterTerrain } from '../../../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { groundLevel } from '../../../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { SPAWN } from '../../../../../../apps/fjordfall/src/world/cove.ts';
import { createObject, createWorld } from '../../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { parseRigidModel, ThreeRigidModels } from '../../../../../../packages/game-assets/three/three-rigid-models.ts';

interface MeadowFixture {
    readonly mesh: TerrainMesh;
    readonly meadow: Meadow;
    readonly scene: THREE.Scene;
    plant(world: Terrain, center?: { x: number; z: number; }, level?: number): number[][];
    dispose(): void;
}

function openMeadow(radius = 1): MeadowFixture {
    const scene = new THREE.Scene();
    const daylight = new Daylight(scene);
    const models = new ThreeRigidModels({ files: {}, baseUrl: '', fetch, parse: parseRigidModel });
    const mesh = new TerrainMesh();
    const meadow = new Meadow(daylight, models, () => {});
    scene.add(mesh, meadow.root);
    function plant(world: Terrain, center = { x: 0, z: 10 }, level = 2) {
        mesh.update(world, center, radius);
        while (mesh.buildNext()) {
        }
        meadow.open(world, SPAWN);
        meadow.draw({ chunks: mesh.origins, level, center });
        const roots: THREE.Vector3[] = [];
        const matrix = new THREE.Matrix4();
        for (const node of meadow.root.children) {
            if (node instanceof MeadowBatch && node.visible && node.name !== 'Leaf') {
                for (let i = 0; i < node.count; i++) {
                    node.getMatrixAt(i, matrix);
                    const root = new THREE.Vector3().setFromMatrixPosition(matrix);
                    roots.push(root);
                }
            }
        }
        return roots.map((p) => p.toArray()).sort();
    }
    function dispose() {
        meadow.dispose();
        mesh.dispose();
        daylight.atmosphere.geometry.dispose();
        daylight.atmosphere.material.dispose();
    }
    return { mesh, meadow, scene, plant, dispose };
}

it('keeps the meadow rooted across streams, edits and undo even without the kit', () => {
    const { plant, mesh, dispose } = openMeadow();
    const world = starterTerrain('Grasslands');
    try {
        const roots = plant(world);
        expect(roots.length).toBeGreaterThan(0);
        expect(roots.some(([x, , z]) => Math.hypot(x, z - 10) < 2)).toBe(false);
        const [x, y, z] = roots.find(([x, , z]) => Math.abs(x) < 5 && z > 0 && z < 6)!;
        const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
        for (const [a, height, b] of roots) {
            ray.ray.origin.set(a, 50, b);
            expect(ray.intersectObject(mesh)[0].point.y).toBeCloseTo(height, 4);
        }
        const cell = { x: Math.floor(x), y, z: Math.floor(z) };
        const lowered = editTerrain(world, cell, { mode: 'Lower', material: 'Grass', radius: 2 });
        expect(groundLevel(lowered, cell)).toBe(y - 1);
        expect(plant(lowered).some(([a, , b]) => a === x && b === z)).toBe(false);
        expect(plant(world)).toEqual(roots);
        const lake = editTerrain(world, cell, { mode: 'Lake', material: 'Water', radius: 2 });
        expect(plant(lake).some(([a, , b]) => a === x && b === z)).toBe(false);
        plant(world, { x: 64, z: -32 });
        expect(plant(world)).toEqual(roots);
        expect(plant({ ...world, seed: 23 })).not.toEqual(roots);
        expect(plant({ ...world, generation: { vegetation: 0, water: 50, mountains: 50, islands: 50, climate: 'Mild' } })).toEqual([]);
        expect(plant(createTerrain('Blank world', 256, 715))).toEqual([]);
    }
    finally {
        dispose();
    }
});
it('shares at most five plant batches across visible chunks and keeps them stable while standing', () => {
    const { scene, plant, dispose } = openMeadow();
    const world = starterTerrain('Grasslands');
    function batches() {
        const result: THREE.InstancedMesh[] = [];
        scene.traverseVisible((node) => {
            if (node instanceof THREE.InstancedMesh) {
                result.push(node);
            }
        });
        return result;
    }
    try {
        plant(world);
        const before = batches();
        const buffers = before.map((batch) => batch.instanceMatrix.version);
        expect(before.length).toBeGreaterThan(0);
        expect(before.length).toBeLessThanOrEqual(5);
        plant(world);
        expect(batches().map((m) => m.uuid)).toEqual(before.map((m) => m.uuid));
        expect(batches().map((batch) => batch.instanceMatrix.version)).toEqual(buffers);
        const dense = plant(world);
        const low = plant(world, SPAWN, 0);
        expect(low.length).toBeGreaterThan(0);
        expect(low.length).toBeLessThan(dense.length);
        expect(plant(world)).toEqual(dense);
    }
    finally {
        dispose();
    }
});

it('extends the grass and pine view on Ultra without moving flowers or keeping distant plants on High', () => {
    const { plant, meadow, dispose } = openMeadow(3);
    const world = starterTerrain('Grasslands');
    try {
        const high = plant(world, SPAWN, 2);
        const flowers = meadow.flowers;
        const grass = meadow.root.getObjectByName('Grass');
        const pine = meadow.root.getObjectByName('Pine');
        expect.assert(grass instanceof MeadowBatch && pine instanceof MeadowBatch);
        const grassFade = compilePlant(grass.material, THREE.ShaderLib.lambert.vertexShader).reach;
        const pineFade = compilePlant(pine.material, THREE.ShaderLib.lambert.vertexShader).reach;
        const grassCount = grass.count;
        const pineCount = pine.count;
        expect([grassFade.value, pineFade.value]).toEqual([23, 48]);

        plant(world, SPAWN, 3);
        expect(grassFade.value).toBeGreaterThan(23);
        expect(pineFade.value).toBeGreaterThan(48);
        expect(grass.count).toBeGreaterThan(grassCount);
        expect(pine.count).toBeGreaterThan(pineCount);
        expect(meadow.flowers).toEqual(flowers);
        expect(plant(world, SPAWN, 2)).toEqual(high);
        expect([grassFade.value, pineFade.value]).toEqual([23, 48]);
    }
    finally {
        dispose();
    }
});

it('keeps objects and their approaches clear and restores the patch after a move', () => {
    const { plant, dispose, meadow } = openMeadow();
    const terrain = starterTerrain('Grasslands');
    const parcel = { ...createObject(createWorld('deliver'), 'parcel', { x: 4, z: 4 }), sketch: createTrout(), turns: 1 };
    try {
        const aroundParcel = ([x, , z]: number[]) => Math.abs(x - 4) < 2 && Math.abs(z - 4) < 2;
        const original = plant(terrain);
        expect(original.some(aroundParcel)).toBe(true);
        meadow.reserve([parcel]);
        expect(plant(terrain).some(aroundParcel)).toBe(false);
        meadow.reserve([]);
        expect(plant(terrain)).toEqual(original);
    }
    finally {
        dispose();
    }
});

it('releases the shared model when leaving the meadow and cancels a return visit before loading', async () => {
    const scene = new THREE.Scene();
    const daylight = new Daylight(scene);
    const kit = new THREE.Group();
    const grass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    grass.name = 'Grass';
    grass.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(grass.geometry.getAttribute('position').count * 3), 3));
    kit.add(grass);
    let released = false;
    grass.geometry.addEventListener('dispose', () => {
        released = true;
    });
    const loaded = Promise.withResolvers<void>();
    const requests: AbortSignal[] = [];
    const models = new ThreeRigidModels({
        files: { 'fjord-meadow': [{ file: 'meadow.glb', bytes: 1, textureBytes: 0, textureSize: 0, heightMetres: 2.6, clipSeconds: {} }] },
        baseUrl: '',
        fetch: async (_, init) => {
            if (init?.signal) {
                requests.push(init.signal);
            }
            return new Response(new Uint8Array([1]));
        },
        parse: async () => ({ scene: kit, animations: [] })
    });
    const meadow = new Meadow(daylight, models, loaded.resolve);
    const world = starterTerrain('Grasslands');
    try {
        meadow.open(world, SPAWN);
        await loaded.promise;
        meadow.draw({ chunks: new Map([['0,0', { x: 0, z: 0 }]]), level: 2, center: SPAWN });
        expect(meadow.root.children.some((child) => child instanceof THREE.InstancedMesh && child.geometry === grass.geometry && child.count > 0)).toBe(true);
        meadow.open(undefined, SPAWN);
        await Promise.resolve();
        expect(released).toBe(true);
        meadow.open(world, SPAWN);
        meadow.open(starterTerrain('Blank world'), SPAWN);
        expect(requests.at(-1)?.aborted).toBe(true);
        expect(meadow.root.children).toHaveLength(0);
    }
    finally {
        meadow.dispose();
        daylight.atmosphere.geometry.dispose();
        daylight.atmosphere.material.dispose();
    }
});

function compilePlant(material: THREE.Material, vertexShader: string) {
    const uniforms: Record<string, THREE.IUniform> = {};
    // Exercise the material's shader inputs without a WebGL context.
    Reflect.apply(material.onBeforeCompile, material, [{ uniforms, vertexShader }]);
    return uniforms;
}

it('tracks the build focus through a Low detail cache hit without moving the grass instances', () => {
    const { plant, meadow, dispose } = openMeadow();
    const world = starterTerrain('Grasslands');
    try {
        plant(world, { x: 0, z: 10 }, 0);
        const grass = meadow.root.getObjectByName('Grass');
        expect.assert(grass instanceof MeadowBatch);
        const version = grass.instanceMatrix.version;
        const uniforms = compilePlant(grass.material, THREE.ShaderLib.lambert.vertexShader);
        expect(uniforms.focus?.value).toEqual(new THREE.Vector2(0, 10));
        plant(world, { x: 2, z: 9 }, 0);
        expect(grass.instanceMatrix.version).toBe(version);
        expect(uniforms.focus.value).toEqual(new THREE.Vector2(2, 9));
    }
    finally {
        dispose();
    }
});

it('keeps pine shadows on the same gust and fade as the crowns and releases their depth material', () => {
    const { plant, meadow, dispose } = openMeadow();
    try {
        plant(starterTerrain('Grasslands'));
        const pine = meadow.root.getObjectByName('Pine');
        expect.assert(pine instanceof MeadowBatch);
        expect(pine.castShadow).toBe(true);
        const depth = pine.customDepthMaterial;
        expect.assert(depth instanceof THREE.MeshDepthMaterial);
        const crown = compilePlant(pine.material, THREE.ShaderLib.lambert.vertexShader);
        const shadow = compilePlant(depth, THREE.ShaderLib.depth.vertexShader);
        for (const key of ['focus', 'reach', 'drift']) {
            expect(shadow[key]).toBeDefined();
            expect(shadow[key]).toBe(crown[key]);
        }
        expect(shadow.lag.value).toBeGreaterThan(0);
        expect(shadow).toEqual(crown);
        let released = false;
        depth.addEventListener('dispose', () => {
            released = true;
        });
        meadow.open(undefined, SPAWN);
        expect(released).toBe(true);
    }
    finally {
        dispose();
    }
});

it('bends grass only at grounded feet and lets the trail recover', () => {
    const { meadow } = openMeadow();
    const world = createTerrain('Grasslands', 256, 715);
    meadow.open(world, SPAWN);
    const feet = { x: 2, z: 3, y: groundLevel(world, { x: 2, z: 3 }) };
    meadow.step(feet, 10);
    expect(meadow.pressure.value.z).toBe(1);
    meadow.step({ ...feet, y: feet.y + 1 }, 40);
    expect(meadow.pressure.value.z).toBeCloseTo(.5);
    meadow.step(undefined, 71);
    expect(meadow.pressure.value.z).toBe(0);
    meadow.dispose();
});
