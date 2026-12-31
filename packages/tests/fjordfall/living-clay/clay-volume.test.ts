import type { BufferGeometry } from 'three';
import {
    assert,
    expect,
    it
} from 'vitest';

import { ClayVolume } from '../../../../apps/fjordfall/living-clay/clay-volume.ts';

const root = { x: 0, y: 1, z: 0 };
const tip = { x: 0, y: 1.65, z: 0 };
const bent = { x: .3, y: 1.65, z: 0 };
const belly = { x: 0, y: -.9, z: 0 };

function expectOneClosedSkin(mesh: BufferGeometry) {
    const indices = mesh.index;
    assert(indices);
    const vertices = mesh.getAttribute('position');
    const neighbours = Array.from({ length: vertices.count }, () => new Set<number>());
    for (let i = 0; i < indices.count; i++) {
        const a = indices.getX(i);
        const b = indices.getX(i % 3 === 2 ? i - 2 : i + 1);
        if (a === b || neighbours[a].has(b)) {
            throw new Error('Invalid directed edge');
        }
        neighbours[a].add(b);
    }
    const reached = new Set([0]);
    for (const a of reached) {
        for (const b of neighbours[a]) {
            if (!neighbours[b].has(a)) {
                throw new Error('Open seam');
            }
            reached.add(b);
        }
    }
    expect(reached.size).toBe(vertices.count);
    expect(vertices.array.every(Number.isFinite)).toBe(true);
    expect(mesh.getAttribute('normal').array.every(Number.isFinite)).toBe(true);
}

it('pulls a tapered ear and bends the existing tip without shifting the belly', () => {
    const clay = new ClayVolume();
    const original = clay.snapshot();
    const far = clay.sample(belly);
    expect(clay.sample(tip)).toBeLessThan(0);
    expect(clay.pull(root, tip)).toBe(true);
    const upright = clay.snapshot();
    expect(clay.sample(tip)).toBeGreaterThan(0);
    expect(clay.sample(bent)).toBeLessThan(0);
    expect(clay.bend(tip, bent)).toBe(true);
    expect(clay.sample(bent)).toBeGreaterThan(0);
    expect(clay.sample(tip)).toBeLessThan(0);
    expect(clay.sample(root)).toBeGreaterThan(0);
    expect(clay.sample(belly)).toBe(far);
    const after = clay.snapshot();
    for (let i = 0; i < 2; i++) {
        const mesh = clay.surface();
        expectOneClosedSkin(mesh);
        mesh.dispose();
        expect(clay.snapshot().every((v, index) => v === after[index])).toBe(true);
    }
    expect(clay.undo()).toBe(true);
    expect(clay.snapshot().every((v, index) => v === upright[index])).toBe(true);
    expect(clay.undo()).toBe(true);
    expect(clay.snapshot().every((v, index) => v === original[index])).toBe(true);
    expect(clay.undo()).toBe(false);
});

it('rejects detached, zero, nonfinite and out-of-bounds gestures without adding history', () => {
    const clay = new ClayVolume();
    for (const method of ['pull', 'bend', 'press'] as const) {
        expect(clay[method](tip, bent)).toBe(false);
        expect(clay[method]({ ...root, y: 1.0625 }, { ...root, y: 1.4 })).toBe(false);
        expect(clay[method](root, root)).toBe(false);
        expect(clay[method](root, { ...tip, y: NaN })).toBe(false);
        expect(clay[method](root, { ...tip, y: 2 })).toBe(false);
    }
    expect(clay.undo()).toBe(false);
});

it('keeps samples beyond the moving brush untouched, including empty space', () => {
    const clay = new ClayVolume();
    const distant = { x: 1, y: 1.65, z: 0 };
    const before = clay.sample(distant);
    clay.pull(root, tip);
    clay.bend(tip, bent);
    expect(clay.sample(distant)).toBe(before);
});

const outline = [
    { x: -1, y: -1 },
    { x: 1, y: -1 },
    { x: 1, y: .25 },
    { x: .25, y: .25 },
    { x: .25, y: 1 },
    { x: -1, y: 1 }
];

it('puffs both faces of the drawn shape while preserving a missing corner and a thin rim', () => {
    const clay = ClayVolume.fromOutline(outline);
    assert(clay);
    expect(clay.sample({ x: .7, y: .7, z: 0 })).toBeLessThan(0);
    expect(clay.sample({ x: -.7, y: .7, z: 0 })).toBeGreaterThan(0);
    for (const z of [-.4, .4]) {
        expect(clay.sample({ x: -.25, y: -.25, z })).toBeGreaterThan(0);
        expect(clay.sample({ x: -.95, y: -.25, z })).toBeLessThan(0);
    }
    const mesh = clay.surface();
    expectOneClosedSkin(mesh);
    mesh.dispose();
    expect(clay.undo()).toBe(false);
});

it('rejects empty, degenerate, tiny, crossed and invalid outlines', () => {
    expect(ClayVolume.fromOutline([])).toBeUndefined();
    expect(ClayVolume.fromOutline([root, root, root])).toBeUndefined();
    expect(ClayVolume.fromOutline(outline.map(({ x, y }) => ({ x: x * .01, y: y * .01 })))).toBeUndefined();
    expect(ClayVolume.fromOutline([outline[0], outline[2], outline[1], outline[5]])).toBeUndefined();
    expect(ClayVolume.fromOutline([...outline, { x: NaN, y: 0 }])).toBeUndefined();
});

it('snaps small misses inside the skin and presses a local hollow with exact undo', () => {
    const clay = new ClayVolume();
    const original = clay.snapshot();
    expect(clay.contact({ x: 0, y: 1.15, z: 0 })).toBeUndefined();
    const hit = clay.contact({ x: 0, y: 1.06, z: 0 });
    assert(hit);
    expect(clay.sample(hit)).toBeGreaterThan(0);
    expect(hit.y).toBeGreaterThanOrEqual(.93);
    expect(clay.press(hit, { x: 0, y: .75, z: 0 })).toBe(true);
    expect(clay.sample({ x: 0, y: .9, z: 0 })).toBeLessThan(0);
    expect(clay.sample({ x: 0, y: .6, z: 0 })).toBeGreaterThan(0);
    expect(clay.sample(belly)).toBeCloseTo(.1);
    expect(clay.undo()).toBe(true);
    expect(clay.snapshot().every((value, i) => value === original[i])).toBe(true);
    expect(clay.undo()).toBe(false);
});

it('keeps repeated pulls and bends joined to the drawing and undoes each gesture separately', () => {
    const clay = ClayVolume.fromOutline(outline);
    assert(clay);
    const start = clay.contact(root);
    assert(start);
    const original = clay.snapshot();
    const middle = { x: 0, y: 1.35, z: 0 };
    const curl = { x: .45, y: 1.55, z: 0 };
    expect(clay.pull(start, middle)).toBe(true);
    expect(clay.pull(middle, tip)).toBe(true);
    expect(clay.bend(tip, bent)).toBe(true);
    expect(clay.bend(bent, curl)).toBe(true);
    expect(clay.sample(curl)).toBeGreaterThan(0);
    const mesh = clay.surface();
    expectOneClosedSkin(mesh);
    mesh.dispose();
    for (const point of [bent, tip, middle, start]) {
        expect(clay.undo()).toBe(true);
        expect(clay.sample(point)).toBeGreaterThan(0);
    }
    expect(clay.snapshot().every((value, i) => value === original[i])).toBe(true);
    expect(clay.undo()).toBe(false);
});

it('rejects a neck lost between sculpting samples and keeps a continuous bridge', () => {
    const bridge = (top: number) => [
        { x: -1, y: -.75 },
        { x: -.25, y: -.75 },
        { x: -.25, y: .01 },
        { x: .25, y: .01 },
        { x: .25, y: -.75 },
        { x: 1, y: -.75 },
        { x: 1, y: .75 },
        { x: .25, y: .75 },
        { x: .25, y: top },
        { x: -.25, y: top },
        { x: -.25, y: .75 },
        { x: -1, y: .75 }
    ];
    const clay = ClayVolume.fromOutline(bridge(.2));
    assert(clay);
    const mesh = clay.surface();
    expectOneClosedSkin(mesh);
    mesh.dispose();
    expect(ClayVolume.fromOutline(bridge(.05))).toBeUndefined();
});
