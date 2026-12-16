import * as THREE from 'three';
import { expect, it } from 'vitest';

import { Daylight } from '../../../../apps/fjordfall/src/scene/landscape/daylight.ts';
import { TerrainMesh } from '../../../../apps/fjordfall/src/scene/terrain-mesh.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';

it('measures distance to solid banks across unloaded chunk edges only on the free surface', () => {
    const base = createTerrain('Blank world', 256, 1);
    const mesh = new TerrainMesh();
    function pool(edits: typeof base.edits) {
        mesh.update({ ...base, edits: { '15,2,4': 'Water', '15,1,4': 'Water', ...edits } }, { x: 15, z: 4 }, 0);
        mesh.buildNext();
    }
    function sample(origin: THREE.Vector3, direction: THREE.Vector3) {
        const [hit] = new THREE.Raycaster(origin, direction).intersectObjects<THREE.Mesh>(mesh.children);
        const geometry = hit.object.geometry;
        const distance = geometry.getAttribute('bankDistance');
        const depths = geometry.getAttribute('waterDepth');
        const { a, b, c } = hit.face!;
        const weights = hit.barycoord!;
        const banks = new THREE.Vector4(0, 0, 0, 0);
        for (const [index, weight] of [[a, weights.x], [b, weights.y], [c, weights.z]]) {
            banks.addScaledVector(new THREE.Vector4().fromBufferAttribute(distance, index), weight);
        }
        return { depth: depths.getX(a), nearest: Math.min(...banks.toArray()) };
    }
    const down = new THREE.Vector3(0, -1, 0);
    const near = new THREE.Vector3(15.95, 4, 4.5);
    try {
        pool({ '16,2,4': 'Rock', '15,2,5': 'Sand' });
        expect(sample(near, down).nearest).toBeCloseTo(.05);
        expect(sample(new THREE.Vector3(15.5, 4, 4.92), down).nearest).toBeCloseTo(.08);
        expect(sample(new THREE.Vector3(15.5, 4, 4.5), down)).toEqual({ depth: 2, nearest: .5 });
        expect(sample(new THREE.Vector3(15.95, 2.5, 3), new THREE.Vector3(0, 0, 1)).depth).toBe(0);
        pool({ '16,2,4': 'Water', '16,1,4': 'Rock' });
        expect(sample(near, down).nearest).toBeGreaterThanOrEqual(1);
    }
    finally {
        mesh.dispose();
    }
});

it('releases the surface material even after dropping to Low', () => {
    const mesh = new TerrainMesh();
    const daylight = new Daylight(new THREE.Scene());
    const terrain = { ...createTerrain('Blank world', 256, 1), edits: { '4,0,4': 'Water' } as const };
    const view = { depth: 0, seconds: 4, level: 2, clear: true };
    let released = false;
    try {
        mesh.update(terrain, { x: 4, z: 4 }, 0);
        mesh.lightWater(daylight, view);
        mesh.buildNext();
        const ray = new THREE.Raycaster(new THREE.Vector3(4.5, 4, 4.5), new THREE.Vector3(0, -1, 0));
        const [hit] = ray.intersectObjects<THREE.Mesh>(mesh.children);
        const material = [hit.object.material].flat()[hit.face!.materialIndex];
        material.addEventListener('dispose', () => {
            released = true;
        });
        mesh.lightWater(daylight, { ...view, level: 0 });
    }
    finally {
        mesh.dispose();
        daylight.atmosphere.geometry.dispose();
        daylight.atmosphere.material.dispose();
    }
    expect(released).toBe(true);
});
