import * as THREE from 'three';
import { expect, it } from 'vitest';

import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import type { GardenPlant } from '../../../../apps/fjordfall/src/scene/garden-plant.ts';
import { plantGarden } from '../../../../apps/fjordfall/src/scene/rendering/stage-visitors.ts';
import { createTerrain, type Terrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('garden'), sketch: extrude(['5'], 1) };
const blank = createTerrain('Blank world', 256, 7);
const sky = { ...createTerrain('Sky Islands', 256, 7), edits: { '40,-1,50': 'Rock' } } as const;

function position(item: WorldObject, terrain?: Terrain, cabin = false) {
    const local = { ...world, objects: [item], ...(terrain && { terrain }) };
    expect(validateWorld(local)).toEqual([]);
    const stage = { scene: new THREE.Scene(), garden: new Set<GardenPlant>(), level: 1, disposed: false, terrain };
    const remove = plantGarden(stage, item, { growth: 'Bloom', cabin });
    const [plant] = stage.garden;
    const point = plant.root.position.clone();
    if (terrain === sky) {
        plant.root.updateMatrixWorld();
        const ray = new THREE.Raycaster(
            new THREE.Vector3((point.x + item.x) / 2, 1, item.z),
            new THREE.Vector3(0, -1, 0)
        );
        expect(ray.intersectObject(plant.root)[0].point.y).toBeCloseTo(point.y);
    }
    remove();
    expect(stage.scene.children).toHaveLength(0);
    return point;
}

it('switches sides on a terrain edge and keeps the cove cabin entrance clear', () => {
    const edge = position(createObject(world, 'edge', { x: 127.5, z: 2 }), blank);
    expect(edge.y).toBe(0);
    expect(edge.x).toBeLessThan(127.5);
    const cove = position(createObject(world, 'edge', { x: 17.5, z: 2 }), undefined, true);
    expect(cove.x).toBeLessThan(17.5 - 1.24);
});

it('keeps the entire bloom outside a rotated large resting friend', () => {
    const sketch = extrude(Array(64).fill('5'.repeat(64)), 12);
    const item = createObject({ ...world, sketch }, 'large', { x: 0, z: 2 });
    for (const turns of [0, 1, 2, 3] as const) {
        const point = position({ ...item, turns }, blank);
        const side = turns % 2 ? Math.abs(point.z - item.z) : Math.abs(point.x - item.x);
        expect(side).toBeGreaterThanOrEqual(1.6 + .45);
    }
});

it('uses rear ground on narrow sky islands and stays attached at home height on a lone pillar', () => {
    const item = createObject(world, 'edge', { x: 40.5, z: 50.5 });
    const rear = position(item, { ...sky, edits: { ...sky.edits, '40,-1,49': 'Rock', '40,-1,48': 'Rock' } });
    expect(rear.z).toBeLessThan(item.z);
    expect(rear.y).toBe(0);
    const isolated = position(item, sky, true);
    expect(isolated.y).toBeGreaterThanOrEqual(0);
    expect(isolated.x).toBeGreaterThan(item.x + 1.24);
});
