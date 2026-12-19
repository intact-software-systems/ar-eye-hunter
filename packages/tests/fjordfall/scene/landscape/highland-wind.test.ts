import * as THREE from 'three';
import { expect, it } from 'vitest';

import { hasWindRidge, HighlandWind } from '../../../../../apps/fjordfall/src/scene/landscape/highland-wind.ts';
import { starterTerrain } from '../../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

const hills = starterTerrain('Highlands');
const foot = { x: 0, z: 10 };
const frame = { poses: [], occupied: undefined, tick: 10 };

function seeds(wind: HighlandWind) {
    const mesh = wind.getObjectByName('Ridge seeds');
    if (!(mesh instanceof THREE.InstancedMesh)) {
        throw Error('Expected a single draw for the seed heads');
    }
    const matrix = new THREE.Matrix4();
    const positions: THREE.Vector3[] = [];
    for (let index = 0; index < mesh.count; index++) {
        mesh.getMatrixAt(index, matrix);
        positions.push(new THREE.Vector3().setFromMatrixPosition(matrix));
    }
    return positions;
}

it('reserves the original Highlands clearing and accepts unrelated terrain edits', () => {
    expect(hasWindRidge(hills)).toBe(true);
    expect(hasWindRidge({ ...hills, edits: { '45,0,22': 'Rock' } })).toBe(true);
    expect(hasWindRidge({ ...hills, edits: { '0,0,1': 'Rock' } })).toBe(false);
    expect(hasWindRidge({ ...hills, edits: { '-1,0,-8': 'Air' } })).toBe(false);
    expect(hasWindRidge({ ...hills, seed: 8 })).toBe(false);
    expect(hasWindRidge(starterTerrain('Grasslands'))).toBe(false);
});

it('a footstep carries one finite gust towards the sail, bows the cloth, then settles', () => {
    const wind = new HighlandWind();
    wind.draw(frame, foot, false);
    const sail = wind.getObjectByName('Ridge sail')!;
    expect(sail.visible).toBe(true);
    const still = sail.rotation.x;
    wind.draw({ ...frame, tick: 20 }, foot, false);
    expect(seeds(wind)).toHaveLength(0);
    const next = { ...foot, z: 9.5 };
    wind.draw({ ...frame, tick: 24 }, next, false);
    wind.draw({ ...frame, tick: 48 }, next, false);
    const early = seeds(wind);
    expect(early.length).toBeGreaterThan(0);
    wind.draw({ ...frame, tick: 100 }, next, false);
    const late = seeds(wind);
    expect(late[0].z).toBeLessThan(early[0].z);
    expect(late[0].y).toBeGreaterThan(early[0].y);
    wind.draw({ ...frame, tick: 167 }, next, false);
    expect(sail.rotation.x).not.toBe(still);
    wind.draw({ ...frame, tick: 345 }, next, false);
    expect(sail.rotation.x).toBe(still);
    expect(seeds(wind)).toHaveLength(0);
    wind.dispose();
});

it('mounting a creation does not fake movement, and a real ride stirs the seeds even without a walker', () => {
    const wind = new HighlandWind();
    wind.draw(frame, foot, false);
    const ride = (tick: number, x: number) => ({ tick, occupied: 'racer', poses: [{ x, z: 7, id: 'racer', y: 0 }] });
    wind.draw(ride(12, -1), undefined, false);
    wind.draw(ride(20, -1), undefined, false);
    expect(seeds(wind)).toHaveLength(0);
    wind.draw(ride(22, -.8), undefined, false);
    wind.draw(ride(44, -.8), undefined, false);
    expect(seeds(wind).length).toBeGreaterThan(0);
    wind.draw(ride(2, -.8), undefined, false);
    expect(seeds(wind)).toHaveLength(0);
    wind.dispose();
});

it('a reduced-motion visit keeps a still, visible sail and never fires moving particles', () => {
    const wind = new HighlandWind();
    wind.draw(frame, foot, true);
    const sail = wind.getObjectByName('Ridge sail')!;
    const still = sail.rotation.clone();
    for (let tick = 11; tick < 180; tick++) {
        wind.draw({ ...frame, tick }, { ...foot, z: 10 - tick * .07 }, true);
        expect(seeds(wind)).toHaveLength(0);
        expect(sail.rotation.equals(still)).toBe(true);
        expect(sail.visible).toBe(true);
    }
    wind.dispose();
});

it('keeps the mast clear of an authored creation and the wind off a flooded trail', () => {
    const world = createWorld('highlands');
    const grid = world.sketch.grid.map((_, index) => Number(index < 40));
    const paper = { ...world, sketch: { ...world.sketch, grid, depth: 1 } };
    const item = createObject(paper, 'bench', { x: -1, z: -7.5 });
    expect(hasWindRidge(hills, [{ item }])).toBe(false);
    expect(hasWindRidge(hills, [{ item: { ...item, z: -6 } }])).toBe(true);
    expect(hasWindRidge(hills, [{ item: { ...item, z: -6, turns: 1 } }])).toBe(false);
    expect(hasWindRidge({ ...hills, edits: { '1,-1,5': 'Water' } })).toBe(false);
    expect(hasWindRidge({ ...hills, edits: { '0,0,7': 'Water' } })).toBe(false);
    expect(hasWindRidge({ ...hills, edits: { '-1,1,-8': 'Water' } })).toBe(false);
});

it('seed heads stay small and airy as the player walks into the gust', () => {
    const wind = new HighlandWind();
    wind.draw(frame, foot, false);
    wind.draw({ ...frame, tick: 14 }, { ...foot, z: 9.6 }, false);
    wind.draw({ ...frame, tick: 60 }, { ...foot, z: 5.5 }, false);
    const mesh = wind.getObjectByName('Ridge seeds') as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    expect(mesh.count).toBeGreaterThan(0);
    for (let index = 0; index < mesh.count; index++) {
        mesh.getMatrixAt(index, matrix);
        expect(matrix.getMaxScaleOnAxis()).toBeLessThan(.12);
    }
    wind.dispose();
});

it('a seed passing the lens scales down instead of covering the path', () => {
    const wind = new HighlandWind();
    wind.draw(frame, foot, false);
    const step = { ...foot, z: 9.6 };
    wind.draw({ ...frame, tick: 14 }, step, false);
    wind.draw({ ...frame, tick: 60 }, step, false);
    const camera = seeds(wind)[0].clone();
    camera.z += .5;
    wind.draw({ ...frame, tick: 60, camera }, step, false);
    const mesh = wind.getObjectByName('Ridge seeds') as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(0, matrix);
    expect(matrix.getMaxScaleOnAxis()).toBeLessThan(.02);
    wind.dispose();
});
