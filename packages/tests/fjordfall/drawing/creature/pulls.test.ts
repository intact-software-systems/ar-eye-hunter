import * as THREE from 'three';
import { expect, it } from 'vitest';

import { pullAt, softLimb } from '../../../../../apps/fjordfall/creature/play/pulls.ts';

const root = { x: 0, y: 0, z: 0 };
const tip = { x: 0, y: 0, z: 1.25 };
const delta = { x: 0.5, y: -1, z: 0 };

it('bends even a two-point stroke under the finger while the tip follows part way', () => {
    const stroke = [root, tip];
    const original = structuredClone(stroke);
    const bent = pullAt(stroke, { x: 0.25, y: 0, z: 0.5 }, delta);
    expect(bent[0]).toEqual(root);
    expect(bent).toContainEqual({ x: 0.5, y: -1, z: 0.5 });
    expect(bent.at(-1)!.x).toBeGreaterThan(0);
    expect(bent.at(-1)!.x).toBeLessThan(0.5);
    expect(stroke).toEqual(original);
});

it('moves the entire far end on a tip grab and eases in by distance from the root', () => {
    const stroke = [0, .02, .04, .06, .1, .6, 1.2, 1.25].map((z) => ({ x: 0, y: 0, z }));
    const bent = pullAt(stroke, tip, delta);
    expect(bent[0]).toEqual(root);
    expect(bent.find((p) => p.z === .1)!.x).toBeLessThan(.05);
    expect(bent.find((p) => p.z === .6)!.x).toBeGreaterThan(.1);
    expect(bent.find((p) => p.z === 1.2)!.x).toBeGreaterThan(.45);
    expect(bent.at(-1)).toEqual({ x: .5, y: -1, z: 1.25 });
});

it('flares into the body and swells again before rounding over at the end', () => {
    const limb = new THREE.Mesh(softLimb([root, tip], .3));
    const width = (z: number) => new THREE.Raycaster(new THREE.Vector3(1, 0, z), new THREE.Vector3(-1, 0, 0)).intersectObject(limb)[0].point.x;
    expect(width(0)).toBeGreaterThan(.32);
    expect(width(-.23)).toBeGreaterThan(.15);
    expect(width(.55)).toBeLessThan(width(0));
    expect(width(1.1)).toBeGreaterThan(width(.55));
    expect(width(1.4)).toBeGreaterThan(.14);
    expect(width(1.4)).toBeLessThan(width(1.25));
});

it('filters hand jitter without straightening the curl or growing the mesh with input density', () => {
    const stroke = Array.from({ length: 1024 }, (_, i) => {
        const angle = Math.PI * i / 1023;
        return { x: Math.sin(angle), y: Math.cos(angle), z: i % 2 ? .04 : -.04 };
    });
    const limb = softLimb(stroke, .15);
    limb.computeBoundingBox();
    expect(limb.boundingBox!.max.x).toBeGreaterThan(1);
    expect(limb.boundingBox!.max.z).toBeLessThan(.26);
    expect(limb.getAttribute('position').count).toBeLessThan(1800);
    expect(limb.getAttribute('normal').array.every(Number.isFinite)).toBe(true);
});

it('holds the root and pulls at the contact even across a sparsely sampled gap', () => {
    const bent = pullAt([root, root, { x: 0, y: 0, z: .05 }, tip], { x: 0, y: 0, z: .6 }, delta);
    expect(bent[0]).toEqual(root);
    expect(bent.some((p) => p.x > .48 && Math.abs(p.z - .6) < .05)).toBe(true);
});

it('keeps the visible clay under the finger after a bend on a short path', () => {
    const bent = pullAt([root, tip], { x: 0, y: 0, z: .625 }, { x: .6, y: 0, z: 0 });
    const clay = new THREE.Mesh(softLimb(bent, .15));
    const ray = new THREE.Raycaster(new THREE.Vector3(.6, 1, .625), new THREE.Vector3(0, -1, 0));
    expect(ray.intersectObject(clay).length).toBeGreaterThan(0);
});
