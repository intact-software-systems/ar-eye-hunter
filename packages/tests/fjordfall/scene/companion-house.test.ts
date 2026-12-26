import * as THREE from 'three';
import { expect, it } from 'vitest';

import {
    cabinFurniture,
    createCompanionHouse,
    fitInsideHouse,
    nestPicture,
    setCabinGate
} from '../../../../apps/fjordfall/src/scene/companions/homes/companion-house.ts';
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
    for (const decoration of ['Flowers', 'Lantern', 'Tree', 'Cushion', 'Shell'] as const) {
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

it('puts the owner on a bed before a chair and reserves a different chair for a guest', () => {
    for (const side of ['left', 'right'] as const) {
        const design = { ...cabin, left: 'Chair', right: 'Chair', [side]: 'Bed' } as const;
        const { owner, guest } = cabinFurniture(design);
        const house = createCompanionHouse(design);
        expect(Math.sign(owner!.x)).toBe(side === 'left' ? -1 : 1);
        expect(Math.sign(guest!.x)).toBe(-Math.sign(owner!.x));
        for (const seat of [owner!, guest!]) {
            for (const dx of [-.45, .45]) {
                for (const dz of [-.45, .45]) {
                    const origin = new THREE.Vector3(seat.x + dx * seat.span, 1.6, seat.z + dz * seat.span);
                    const ray = new THREE.Raycaster(origin, new THREE.Vector3(0, -1, 0));
                    expect(ray.intersectObject(house)[0].point.y).toBeCloseTo(seat.y);
                }
            }
        }
    }
    const single = cabinFurniture({ ...cabin, left: 'Chair' });
    expect(single.owner!.x).toBeLessThan(0);
    expect(single.guest).toBeUndefined();
    expect(cabinFurniture({ ...cabin, left: 'Chair', right: 'Chair' }).guest!.x).toBeGreaterThan(0);
    expect(cabinFurniture(cabin).owner).toBeUndefined();
});

it('swings both leaves from the front edge into the cabin without hiding the owner', () => {
    const house = createCompanionHouse(cabin);
    for (const openness of [0, .5, 1]) {
        setCabinGate(house, openness);
        house.updateMatrixWorld();
        for (const x of [-.5, .5]) {
            const z = front(house, x, .34);
            if (openness === 0) {
                expect(z).toBeGreaterThan(1);
            }
            else if (openness === 1) {
                expect(z).toBeLessThan(-.8);
            }
            else {
                expect(z).toBeGreaterThan(.65);
                expect(z).toBeLessThan(1);
            }
            expect(front(house, x, .9)).toBeLessThan(-.8);
        }
    }
});

it('shows a gold fan above the stand without blocking the gate or displacing the other chair', () => {
    const design = { ...cabin, left: 'Shell', right: 'Chair' } as const;
    const house = createCompanionHouse(design);
    expect(front(house, -1.22, .8)).toBeGreaterThan(.5);
    expect(front(house, -.98, .6)).toBeGreaterThan(.5);
    expect(front(house, -.98, .8)).toBeLessThan(-.8);
    expect(front(house, -.79, .6)).toBeLessThan(-.8);
    expect(cabinFurniture(design).owner!.x).toBeGreaterThan(0);
});

it('hangs a tiny copy of the drawing above the bed and leaves the original in place', () => {
    const world = createWorld('den');
    const drawing = createObject(world, 'star', { x: 4, z: 2 });
    const sketch = { ...drawing.sketch, grid: drawing.sketch.grid.map((_, i) => i === 65 ? 1 : 0) };
    const design = { ...cabin, mural: nestPicture({ ...drawing, sketch }) };
    expect(design.mural).toContain(Number.parseInt(sketch.palette[0].colour.slice(1), 16));
    const picture = createCompanionHouse(design);
    expect(front(picture, 0, 1.25)).toBeGreaterThan(-.95);
    expect(sketch.grid.filter(Boolean)).toEqual([1]);
});
