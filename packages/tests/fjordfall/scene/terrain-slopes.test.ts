import * as THREE from 'three';
import { expect, it } from 'vitest';

import { buildChunk } from '../../../../apps/fjordfall/src/scene/landscape/build-chunk.ts';
import { computeMeadow } from '../../../../apps/fjordfall/src/scene/landscape/meadow/compute-meadow.ts';
import { createTerrain, type Terrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { groundLevel } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { SPAWN } from '../../../../apps/fjordfall/src/world/cove.ts';

const valley = createTerrain('Fjordfall', 256, 7);

function pick(land: THREE.BufferGeometry, x: number, z: number) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0));
    return ray.intersectObject(new THREE.Mesh(land))[0];
}

function heights(land: THREE.BufferGeometry, x: number, z: number) {
    const vertices = land.getAttribute('position');
    const levels = new Set<number>();
    for (let i = 0; i < vertices.count; i++) {
        if (vertices.getX(i) === x && vertices.getZ(i) === z) {
            levels.add(vertices.getY(i));
        }
    }
    return [...levels].sort((a, b) => a - b);
}

it('joins the two- and three-metre terraces across separately loaded chunks and picks the slope', () => {
    const west = buildChunk(valley, { x: 0, z: 0 }).land;
    const east = buildChunk(valley, { x: 16, z: 0 }).land;
    const seam = heights(west, 16, 2);
    expect(seam).toHaveLength(1);
    expect(seam).toEqual(heights(east, 16, 2));
    expect(seam[0]).toBeGreaterThan(2);
    expect(seam[0]).toBeLessThan(3);
    for (const [land, x, y] of [[west, 15.5, 2], [east, 16.5, 3]] as const) {
        const hit = pick(land, x, 2.5);
        expect(hit.point.y).toBeCloseTo(y, 1);
        expect(hit.normal!.x).toBeLessThan(-.25);
        expect(hit.normal!.y).toBeGreaterThan(.5);
        expect(pick(land, 16, 2.5).point.y).toBeCloseTo(seam[0]);
    }
});

it('keeps the exposed underside at the world floor beside a deep edit', () => {
    const world: Terrain = { ...valley, edits: { '15,-255,2': 'Air' } };
    const { land } = buildChunk(world, { x: 16, z: 0 });
    const up = new THREE.Raycaster(new THREE.Vector3(16.5, -257, 2.5), new THREE.Vector3(0, 1, 0));
    expect(up.intersectObject(new THREE.Mesh(land))[0].point.y).toBe(-256);
});

it('supports creations placed at ground level at every cell centre', () => {
    const { land } = buildChunk(valley, { x: 16, z: 0 });
    for (let x = 16.5; x < 32; x++) {
        for (let z = .5; z < 16; z++) {
            expect(pick(land, x, z).point.y, [x, z].join(',')).toBe(groundLevel(valley, { x, z }));
        }
    }
});

it('plants meadow roots on the visible slope even away from cell centres', () => {
    const world = createTerrain('Grasslands', 256, 7);
    const origin = { x: 16, z: 0 };
    const { land } = buildChunk(world, origin);
    const beds = computeMeadow({ world, spawn: SPAWN, clearings: [] }, origin);
    const roots = [...beds.Grass, ...beds.Flowers, ...beds.Reeds, ...beds.Pine];
    expect(roots.length).toBeGreaterThan(0);
    for (const { x, y, z } of roots) {
        expect(y, [x, z].join(',')).toBeCloseTo(pick(land, x, z).point.y, 5);
    }
});

it('keeps spring flowers off submerged sand', () => {
    const world: Terrain = { ...createTerrain('Archipelago', 256, 715), season: 'Spring' };
    const beds = computeMeadow({ world, spawn: SPAWN, clearings: [] }, { x: 16, z: 0 });
    expect(beds.Flowers.length).toBeGreaterThan(0);
    expect(beds.Flowers.every((root) => root.y >= 0)).toBe(true);
});

it('ends the slope at a neighbouring timber edit without a hole or a collapsed triangle', () => {
    const world: Terrain = { ...valley, edits: { '15,2,2': 'Wood' } };
    const { land } = buildChunk(world, { x: 16, z: 0 });
    expect(heights(land, 16, 3)).toContain(3);
    expect(heights(land, 16, 4)).toHaveLength(1);
    const positions = land.getAttribute('position');
    const indices = land.getIndex()!;
    const vertex = (i: number) => new THREE.Vector3().fromBufferAttribute(positions, indices.getX(i));
    for (let i = 0; i < indices.count; i += 3) {
        const triangle = new THREE.Triangle(vertex(i), vertex(i + 1), vertex(i + 2));
        expect(triangle.getArea()).toBeGreaterThan(0);
        expect(triangle.getNormal(new THREE.Vector3()).y).toBeGreaterThanOrEqual(0);
    }
    const wall = new THREE.Raycaster(new THREE.Vector3(15.9, 2.6, 3.1), new THREE.Vector3(1, 0, 0));
    expect(wall.intersectObject(new THREE.Mesh(land))[0].point.x).toBe(16);
});

it('keeps steep faces, banks, floating islands and world edges sharp beside natural slopes', () => {
    const { land } = buildChunk(valley, { x: 16, z: 0 });
    expect(heights(land, 21, 2)).toEqual([7, 8, 9]);
    expect(heights(land, 21, 6)).toHaveLength(1);
    const beach = buildChunk(createTerrain('Archipelago', 256, 715), { x: 16, z: 0 });
    expect(heights(beach.land, 22, 1)).toEqual([-1, 0]);
    expect(heights(beach.water!, 22, 1)).toEqual([0]);
    const sky = buildChunk(createTerrain('Sky Islands', 256, 7), { x: 0, z: -96 });
    expect(heights(sky.land, 16, -94)).toContain(11);
    const edge = buildChunk(valley, { x: 112, z: -96 });
    expect(heights(edge.land, 128, -96)).toContain(22);
    expect(pick(edge.land, 128.01, -95.5)).toBeUndefined();
});
