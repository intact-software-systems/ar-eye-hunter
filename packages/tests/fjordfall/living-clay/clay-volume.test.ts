import type { BufferGeometry } from 'three';
import { expect, it } from 'vitest';
import { ClayVolume } from '../../../../apps/fjordfall/living-clay/clay-volume.ts';

const root = { x: 0, y: 1, z: 0 };
const tip = { x: 0, y: 1.65, z: 0 };
const bent = { x: .3, y: 1.65, z: 0 };
const belly = { x: 0, y: -.9, z: 0 };

function expectOneClosedSkin(mesh: BufferGeometry) {
    const indices = mesh.index!;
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
    for (const method of ['pull', 'bend'] as const) {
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
