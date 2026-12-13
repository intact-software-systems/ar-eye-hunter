import * as THREE from 'three';
import { expect, it } from 'vitest';
import { TerrainMesh } from '../../../../apps/fjordfall/src/scene/terrain-mesh.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { lagoonSites } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';

it('picks the transparent lagoon surface above an opaque seabed', () => {
    const terrain = createTerrain('Archipelago', 256, 715);
    const { water } = lagoonSites(terrain, { radius: 2, height: 1.5 })[0];
    const mesh = new TerrainMesh();
    mesh.update(terrain, water, 0);
    mesh.buildNext();
    const ray = new THREE.Raycaster(new THREE.Vector3(water.x, 10, water.z), new THREE.Vector3(0, -1, 0));
    const hits = ray.intersectObjects<THREE.Mesh>(mesh.children);
    const surface = hits[0];
    expect(surface.point.y).toBeCloseTo(0);
    const materials = [surface.object.material].flat();
    expect(materials[surface.face!.materialIndex]).toMatchObject({ transparent: true, depthWrite: false });
    const floor = hits.find((hit) => hit.point.y < 0)!;
    expect(materials[floor.face!.materialIndex].transparent).toBe(false);
    mesh.dispose();
});
