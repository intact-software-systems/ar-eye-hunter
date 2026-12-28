import * as THREE from 'three';
import { expect, it } from 'vitest';

import type { RainbowBridge } from '../../../../../apps/fjordfall/src/play/effects/rainbow-bridge.ts';
import { createLandscape } from '../../../../../apps/fjordfall/src/scene/landscape/create-landscape.ts';
import { FogLamps } from '../../../../../apps/fjordfall/src/scene/landscape/fog-lamps.ts';
import { WorldEffectDisplay } from '../../../../../apps/fjordfall/src/scene/world-effect/world-effect-display.ts';

const low = { terrain: undefined, level: 0, reduced: true };
const camera = { x: 6, y: 1.8, z: -4, yaw: 0, pitch: 0 };
const frame = { camera, tick: 40, poses: [] };
const across: RainbowBridge = {
    start: { x: 6, z: -4 },
    end: { x: 6, z: -23 },
    width: 2,
    length: 19,
    direction: 'North',
    floor: 0
};

function surface(display: THREE.Object3D, origin: THREE.Vector3, direction: number) {
    display.updateMatrixWorld();
    const meshes: THREE.Mesh[] = [];
    display.traverseVisible((node) => {
        if (node instanceof THREE.Mesh) {
            meshes.push(node);
        }
    });
    return new THREE.Raycaster(origin, new THREE.Vector3(0, direction, 0)).intersectObjects(meshes, false)[0]?.point.y;
}

it('fills the exact walkable width and both landings on Low with a solid underside', () => {
    const display = new WorldEffectDisplay(new FogLamps());
    display.draw({ ...frame, rainbowBridge: across }, low);
    for (const z of [-4.001, -6, -14, -22, -22.999]) {
        for (const x of [5.001, 5.3, 6, 6.6, 6.999]) {
            const top = surface(display, new THREE.Vector3(x, 2, z), -1);
            expect(top).toBeGreaterThanOrEqual(0);
            expect(top).toBeLessThan(.1);
            expect(surface(display, new THREE.Vector3(x, -2, z), 1)).toBeLessThan(0);
        }
        expect(surface(display, new THREE.Vector3(4.99, 2, z), -1)).toBeUndefined();
        expect(surface(display, new THREE.Vector3(7.01, 2, z), -1)).toBeUndefined();
    }
    expect(surface(display, new THREE.Vector3(6, 2, -3.99), -1)).toBeUndefined();
    expect(surface(display, new THREE.Vector3(6, 2, -23.01), -1)).toBeUndefined();
});

it('keeps a westbound deck fixed through camera changes and clears it on stop and editing', () => {
    const display = new WorldEffectDisplay(new FogLamps());
    const rainbowBridge: RainbowBridge = {
        ...across,
        direction: 'West',
        floor: 5,
        start: { x: 16.75, z: 1 },
        end: { x: 8.5, z: 1 },
        length: 8.25
    };
    const middle = new THREE.Vector3(11, 9, 1);
    display.draw({ ...frame, rainbowBridge }, low);
    const top = surface(display, middle, -1);
    expect(top).toBeGreaterThanOrEqual(5);
    expect(top).toBeLessThan(5.1);
    display.draw({ ...frame, rainbowBridge, camera: { ...camera, yaw: Math.PI }, tick: 900 }, { ...low, level: 3, reduced: false });
    expect(surface(display, middle, -1)).toBe(top);
    display.draw(frame, low);
    expect(surface(display, middle, -1)).toBeUndefined();
    display.draw({ ...frame, rainbowBridge }, low);
    display.reset();
    expect(surface(display, middle, -1)).toBeUndefined();
});

it('clears only the two overlapping cove flower ledges and restores them after crossing', () => {
    const scene = new THREE.Scene();
    const { shore } = createLandscape(scene);
    const display = new WorldEffectDisplay(new FogLamps());
    scene.add(display);
    const bank = (x: number) => [-6.4, -21.6].map((z) => surface(scene, new THREE.Vector3(x, 1.5, z), -1));
    const original = bank(6);
    const neighbours = bank(9);
    expect(original.every((height) => height !== undefined && height > 0)).toBe(true);
    display.draw({ ...frame, rainbowBridge: across }, { ...low, shore });
    for (const x of [5.02, 6, 6.98]) {
        for (const height of bank(x)) {
            expect(height).toBeGreaterThanOrEqual(0);
            expect(height).toBeLessThan(.1);
        }
    }
    expect(bank(9)).toEqual(neighbours);
    display.draw(frame, { ...low, shore });
    expect(bank(6)).toEqual(original);
});
