import * as THREE from 'three';
import { expect, it } from 'vitest';

import { solid } from '../../../../apps/fjordfall/magic-pencil/sketch/solid.ts';

it('keeps the drawn sides of a box pickable and centres its flat faces on the requested depth', () => {
    const box = new THREE.Mesh(solid([{ x: 1, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 4 }, { x: 1, y: 4 }], .6));
    for (const side of [-1, 1]) {
        const cap = pick(box, [1.7, 3, 2 * side], [0, 0, -side]);
        expect(cap.point.z).toBeCloseTo(side * .3);
        expect(cap.face?.normal.z).toBeCloseTo(side);
        const wall = pick(box, [2 + 2 * side, 3, 0], [-side, 0, 0]);
        expect(wall.point.x).toBeCloseTo(2 + side);
        expect(wall.face?.normal.x).toBeCloseTo(side);
        const bevel = pick(box, [2 + .995 * side, 3, 2], [0, 0, -1]);
        expect(bevel.point.z).toBeLessThan(.3);
        expect(bevel.face!.normal.x * side).toBeGreaterThan(0);
        expect(bevel.face!.normal.z).toBeGreaterThan(0);
    }

    const tint = box.geometry.getAttribute('color');
    expect(tint.count).toBe(box.geometry.getAttribute('position').count);
    expect(Math.min(...tint.array)).toBeGreaterThan(.55);
    expect(Math.max(...tint.array)).toBeGreaterThan(.95);
});

it('keeps a narrow notch open between two tips and exposes both inner walls', () => {
    const fork = new THREE.Mesh(solid([
        { x: -1, y: -1 },
        { x: 1, y: -1 },
        { x: .02, y: 1 },
        { x: .01, y: 0 },
        { x: -.01, y: 0 },
        { x: -.02, y: 1 }
    ], .4));
    expect(pick(fork, [0, .6, 2], [0, 0, -1])).toBeUndefined();
    for (const side of [-1, 1]) {
        expect(pick(fork, [0, .6, 0], [side, 0, 0]).point.x).toBeCloseTo(.016 * side, 4);
        expect(pick(fork, [.025 * side, .97, 1], [0, 0, -1]).point.z).toBeGreaterThan(0);
    }
});

it('follows a roof slope and a thin round disc without inflating either outline', () => {
    const roof = new THREE.Mesh(solid([{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], .8));
    expect(pick(roof, [.25, 2, 0], [0, -1, 0]).point.y).toBeCloseTo(.75);
    const circle = Array.from({ length: 96 }, (_, i) => {
        const angle = Math.PI * i / 48;
        return { x: .04 * Math.cos(angle), y: .04 * Math.sin(angle) };
    });
    const disc = new THREE.Mesh(solid(circle, .003));
    expect(pick(disc, [1, 0, 0], [-1, 0, 0]).point.x).toBeCloseTo(.04, 5);
    expect(pick(disc, [0, 0, 1], [0, 0, -1]).point.z).toBeCloseTo(.0015, 5);
});

function pick(mesh: THREE.Mesh, origin: THREE.Vector3Tuple, direction: THREE.Vector3Tuple) {
    return new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...direction)).intersectObject(mesh)[0];
}
