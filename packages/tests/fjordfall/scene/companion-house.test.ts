import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createCompanionHouse, fitInsideHouse } from '../../../../apps/fjordfall/src/scene/companion-house.ts';
import type { CompanionHouse } from '../../../../apps/fjordfall/src/world/companion-choice.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const cabin: CompanionHouse = { roof: 'Gable', paint: 'Berry', left: 'Empty', right: 'Empty' };

function height(house: THREE.Group, x: number) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, 4, 0), new THREE.Vector3(0, -1, 0));
    return ray.intersectObject(house)[0].point.y;
}

function front(house: THREE.Group, x: number, y: number) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, y, 4), new THREE.Vector3(0, 0, -1));
    return ray.intersectObject(house)[0].point.z;
}

it('fits the same plot and leaves the centre open under three distinct rooflines', () => {
    const slopes = new Map<string, number>();
    for (const roof of ['Gable', 'Round', 'Flat'] as const) {
        const house = createCompanionHouse({ ...cabin, roof });
        const bounds = new THREE.Box3().setFromObject(house);
        expect(bounds.max.x).toBeCloseTo(2);
        expect(bounds.min.x).toBeCloseTo(-2);
        expect(bounds.max.z).toBeCloseTo(1.2);
        expect(bounds.min.z).toBeCloseTo(-1.2);
        expect(bounds.max.y).toBeLessThanOrEqual(3);
        for (const x of [-.8, 0, .8]) {
            for (const y of [.05, .8, 1.6]) {
                expect(front(house, x, y)).toBeLessThan(-.8);
            }
        }
        slopes.set(roof, height(house, 0) - height(house, 1.15));
    }
    expect(slopes.get('Flat')).toBeCloseTo(0);
    expect(slopes.get('Round')).toBeGreaterThan(.05);
    expect(slopes.get('Gable')).toBeGreaterThan(slopes.get('Round')! + .08);
});

it('puts each decoration on the chosen side of the deck without covering the drawing', () => {
    for (const decoration of ['Flowers', 'Lantern', 'Tree', 'Cushion'] as const) {
        for (const side of ['left', 'right'] as const) {
            const house = createCompanionHouse({ ...cabin, [side]: decoration });
            const x = side === 'left' ? -1.22 : 1.22;
            expect(front(house, x, .135)).toBeGreaterThan(.5);
            expect(front(house, -x, .135)).toBeLessThan(-.8);
            expect(front(house, x * .65, .135)).toBeLessThan(-.8);
        }
    }
});

it('fits a full canvas inside the open doorway without resizing the saved drawing', () => {
    const world = createWorld('home');
    const sketch = { ...world.sketch, grid: Array(64 * 64).fill(1) };
    const item = { ...createObject({ ...world, sketch }, 'square', { x: 0, z: 0 }), scale: .5 };
    const fitted = fitInsideHouse(item);
    expect(fitted.scale).toBeCloseTo(.992 / 6.4);
    expect(item.scale).toBe(.5);
    expect(fitInsideHouse(fitted)).toBe(fitted);
});

it('lights both window sills and brings the chosen lantern light forward with the rotated porch', () => {
    const house = createCompanionHouse({ ...cabin, right: 'Lantern' });
    house.rotation.y = Math.PI / 2;
    house.updateMatrixWorld();
    const lights = house.children.filter((child) => child instanceof THREE.PointLight);
    const warm = lights.filter((light) => light.color.r > light.color.b && light.intensity > 0);
    const positions = warm.map((light) => light.getWorldPosition(new THREE.Vector3()));
    expect(positions.some(({ x, z }) => x < 0 && z > .8)).toBe(true);
    expect(positions.some(({ x, z }) => x > .5 && z < -.8)).toBe(true);
    expect(lights.every((light) => light.distance > 0 && light.distance < 4 && !light.castShadow)).toBe(true);
});
