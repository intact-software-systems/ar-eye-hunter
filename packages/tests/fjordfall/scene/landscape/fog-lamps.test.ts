import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createCompanionHouse } from '../../../../../apps/fjordfall/src/scene/companions/homes/companion-house.ts';
import { disposeTree } from '../../../../../apps/fjordfall/src/scene/dispose-tree.ts';
import { FogLamps } from '../../../../../apps/fjordfall/src/scene/landscape/fog-lamps.ts';

function glowingPositions(root: THREE.Group) {
    const positions: THREE.Vector3[] = [];
    root.traverseVisible((node) => {
        if (
            node instanceof THREE.Mesh && node.material instanceof THREE.ShaderMaterial &&
            node.material.depthTest && !node.material.depthWrite
        ) {
            positions.push(node.getWorldPosition(new THREE.Vector3()));
        }
    });
    return positions;
}

it('limits illuminated drawings to four, clears their halos at rest and follows a moving light', () => {
    const lamps = new FogLamps();
    lamps.illuminate(.08, new THREE.Vector3());
    for (let x = 1; x <= 5; x++) {
        lamps.lightDrawing({ x, y: 1, z: 3 }, '#FF6600');
    }
    expect(glowingPositions(lamps)).toEqual([1, 2, 3, 4].map((x) => new THREE.Vector3(x, 2.5, 3)));
    lamps.reset();
    expect(glowingPositions(lamps)).toEqual([]);
    lamps.lightDrawing({ x: -5, y: 0, z: 9 }, '#00AAFF');
    expect(glowingPositions(lamps)).toEqual([new THREE.Vector3(-5, 1.5, 9)]);
    disposeTree(lamps);
});

it('anchors fog to the rotated porch lamp and the opposite window without intercepting clicks', () => {
    const design = { roof: 'Flat', paint: 'Berry', left: 'Lantern', right: 'Empty' } as const;
    const house = createCompanionHouse(design, 'shared');
    house.rotation.y = Math.PI / 2;
    house.updateMatrixWorld();
    const ray = new THREE.Raycaster(new THREE.Vector3(4, .79, 1.11), new THREE.Vector3(-1, 0, 0));
    const distances = () => ray.intersectObject(house).map((hit) => hit.distance);
    const original = distances();
    const lamps = new FogLamps();
    lamps.illuminate(.08, new THREE.Vector3());
    lamps.lightHome(house, design);
    const positions = glowingPositions(house);
    expect(positions.some(({ x, z }) => x > .5 && z > .8)).toBe(true);
    expect(positions.some(({ x, z }) => x < 0 && z < -.8)).toBe(true);
    expect(distances()).toEqual(original);
    disposeTree(house);
});

it('reuses the same four cabin lights on decorated homes without consuming the drawing budget', () => {
    const lamps = new FogLamps();
    const design = { roof: 'Flat', paint: 'Berry', left: 'Empty', right: 'Empty' } as const;
    const homes = [0, 1, 10, 11].map((x) => {
        const home = new THREE.Group();
        home.position.x = x;
        lamps.lightHome(home, x >= 10 ? { ...design, right: 'Lantern' } : design);
        return home;
    });
    const lights = () => homes.flatMap((home) => home.getObjectsByProperty('type', 'PointLight'));
    const first = lights();
    for (let x = 0; x < 5; x++) {
        lamps.lightDrawing({ x, y: 0, z: 0 }, '#ff6600');
    }
    lamps.illuminate(.08, new THREE.Vector3(10, 0, 0));
    expect(glowingPositions(lamps)).toHaveLength(4);
    expect(lights()).toHaveLength(4);
    expect(lights().every((light) => first.includes(light))).toBe(true);
    lamps.reset();
    expect(homes.flatMap(glowingPositions).filter((p) => p.x > 10 && p.z > 0)).toHaveLength(2);
    homes.forEach((home) => disposeTree(home));
    disposeTree(lamps);
});
