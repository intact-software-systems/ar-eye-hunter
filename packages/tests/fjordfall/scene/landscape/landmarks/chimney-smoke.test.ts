import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createVillageDrawing } from '../../../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { CreationMesh } from '../../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { ChimneySmoke } from '../../../../../../apps/fjordfall/src/scene/landscape/landmarks/chimney-smoke.ts';
import { createTerrain } from '../../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('workshop');
const part = createVillageDrawing(world, 'Chimney');
const view = { level: 2, reduced: false, terrain: undefined };
const camera = { x: 3, y: 2, z: 10 };
function puffs(scene: THREE.Scene) {
    const centers: THREE.Vector3[] = [];
    scene.updateMatrixWorld();
    scene.traverseVisible((node) => {
        if (node instanceof THREE.InstancedMesh) {
            const transform = new THREE.Matrix4();
            for (let i = 0; i < node.count; i++) {
                node.getMatrixAt(i, transform);
                centers.push(new THREE.Vector3().setFromMatrixPosition(transform).applyMatrix4(node.matrixWorld));
            }
        }
    });
    return centers;
}

it('follows the live top of a renamed and scaled chimney, pauses and holds still on reduced motion', () => {
    const scene = new THREE.Scene();
    const smoke = new ChimneySmoke(scene);
    const chimney = new CreationMesh({ ...part, name: 'Bakery', scale: 1.5 }, new THREE.MeshLambertMaterial());
    chimney.root.position.set(2, 5, 3);
    smoke.show([chimney]);
    expect(puffs(scene)).toEqual([]);
    smoke.play(10, camera, view);
    const first = puffs(scene);
    expect(first.length).toBeGreaterThan(1);
    expect(first.every((point) => point.y >= 6.8)).toBe(true);
    smoke.play(10, camera, view);
    expect(puffs(scene)).toEqual(first);
    smoke.play(40, camera, view);
    expect(puffs(scene)).not.toEqual(first);
    chimney.root.position.set(-4, 2, 5);
    const calm = { ...view, reduced: true, level: 0 };
    smoke.play(45, camera, calm);
    const quiet = puffs(scene);
    expect(quiet.length).toBeGreaterThan(0);
    expect(quiet.length).toBeLessThan(first.length);
    expect(quiet.every((point) => Math.abs(point.x + 4) < 2 && point.y > 3.79 && Math.abs(point.z - 5) < 1)).toBe(true);
    smoke.play(190, camera, calm);
    expect(puffs(scene)).toEqual(quiet);
    smoke.reset();
    expect(puffs(scene)).toEqual([]);
    chimney.dispose();
});

it('suppresses broken, flooded and near-camera chimney smoke, releasing the batch on return to build', () => {
    const scene = new THREE.Scene();
    const smoke = new ChimneySmoke(scene);
    const chimney = new CreationMesh(part, new THREE.MeshLambertMaterial());
    const other = new CreationMesh({ ...createVillageDrawing(world, 'Wall'), name: 'Chimney' }, new THREE.MeshLambertMaterial());
    smoke.show([other, chimney]);
    chimney.root.visible = false;
    smoke.play(1, camera, view);
    expect(puffs(scene)).toEqual([]);
    chimney.root.visible = true;
    smoke.play(2, { x: 0, y: 1.5, z: 0 }, view);
    expect(puffs(scene)).toEqual([]);
    smoke.play(2, { x: .6, y: 2.88, z: 0 }, view);
    expect(puffs(scene)).toEqual([]);
    const terrain = { ...createTerrain('Blank world', 256, 1), edits: { '0,1,0': 'Water' } as const };
    smoke.play(3, camera, { ...view, terrain });
    expect(puffs(scene)).toEqual([]);
    smoke.play(4, camera, view);
    expect(puffs(scene).length).toBeGreaterThan(0);
    smoke.show([other]);
    expect(scene.children).toHaveLength(0);
    smoke.play(5, camera, view);
    expect(scene.children).toHaveLength(0);
    chimney.dispose();
    other.dispose();
});

it('starts both stacks with workshop power and clears them on replay', () => {
    const scene = new THREE.Scene();
    const smoke = new ChimneySmoke(scene);
    const workshop = new CreationMesh({ ...part, scale: 2 }, new THREE.MeshLambertMaterial());
    smoke.play(12, camera, view);
    expect(puffs(scene)).toEqual([]);
    smoke.play(13, camera, { ...view, workshop });
    const steam = puffs(scene);
    expect(steam.some((point) => point.x < 0 && point.y > 5.6)).toBe(true);
    expect(steam.some((point) => point.x > 0 && point.y > 5.2)).toBe(true);
    smoke.play(0, camera, view);
    expect(puffs(scene)).toEqual([]);
    smoke.reset();
    workshop.dispose();
});
