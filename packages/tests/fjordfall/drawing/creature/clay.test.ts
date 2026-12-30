import * as THREE from 'three';
import { expect, it } from 'vitest';
import { pullOutline, startPath } from '../../../../../apps/fjordfall/creature/drawing.ts';

import {
    bend,
    ClayBody,
    outlineFrom,
    tailGeometry
} from '../../../../../apps/fjordfall/creature/clay.ts';

const elbow = [
    { x: -1, y: -1 },
    { x: 2, y: -1 },
    { x: 2, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 2 },
    { x: -1, y: 2 }
];

it('closes a short gap on a resampled working copy and leaves the sketch intact', () => {
    const stroke = [...elbow, { x: -1, y: -0.9 }];
    const original = structuredClone(stroke);
    const outline = outlineFrom(stroke, 0.15);
    expect(stroke).toEqual(original);
    if (!outline) {
        throw Error('Should close this gap');
    }
    for (const [i, point] of outline.entries()) {
        const next = outline[(i + 1) % outline.length];
        expect(Math.hypot(next.x - point.x, next.y - point.y)).toBeLessThan(0.2);
    }
    expect(outline.some((point) => Math.hypot(point.x, point.y) < 0.1)).toBe(true);
});

it('leaves open, tiny and ambiguous strokes editable, even when only the closing edge crosses', () => {
    expect(outlineFrom(elbow, 0.15)).toBeUndefined();
    expect(outlineFrom(elbow.map(({ x, y }) => ({ x: x * 0.01, y: y * 0.01 })), 0.15)).toBeUndefined();
    const crossing = [elbow[0], elbow[4], elbow[1], elbow[5], elbow[0]];
    expect(outlineFrom(crossing, 0.15)).toBeUndefined();
    expect(outlineFrom([{ x: -0.05, y: 0 }, { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 0, y: 1 }, { x: 2, y: 1 }, { x: 0.05, y: 0 }], 0.15)).toBeUndefined();
});

it('rounds both sides of the sketch, keeping attachments on the surface as fullness changes', () => {
    const body = new ClayBody(elbow, 1);
    const plump = new ClayBody([...elbow].reverse(), 2);
    expect(body.surface(1, 1)).toBeUndefined();
    expect(body.surface(-1.1, 0)).toBeUndefined();
    const height = body.surface(1, -0.5);
    expect(height).toBeGreaterThan(0.2);
    expect(body.surface(1, -0.95)).toBeLessThan(height!);
    expect(plump.surface(1, -0.5)).toBeCloseTo(2 * height!);
    const mesh = new THREE.Mesh(body.geometry);
    for (const direction of [1, -1]) {
        const hit = new THREE.Raycaster(new THREE.Vector3(1, -0.5, 5 * direction), new THREE.Vector3(0, 0, -direction)).intersectObject(mesh)[0];
        expect(hit.point.z).toBeCloseTo(direction * height!);
    }
    const target = new THREE.Vector3(1, -0.5, 0);
    for (const view of [new THREE.Vector3(5, 0, 0), new THREE.Vector3(2, 3, -4)]) {
        const ray = new THREE.Raycaster(target.clone().add(view), view.clone().negate().normalize());
        expect(ray.intersectObject(mesh)[0].distance).toBeLessThan(view.length());
    }
    expectClosed(body.geometry);
});

it('gives even a short two-point tail a rounded overlapping base and narrower rounded tip', () => {
    const tail = tailGeometry([{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0.5 }], 0.1);
    expectClosed(tail);
    tail.computeBoundingBox();
    expect(tail.boundingBox!.min.z).toBeLessThan(-0.05);
    expect(tail.boundingBox!.max.z).toBeGreaterThan(0.51);
    const mesh = new THREE.Mesh(tail);
    const width = (z: number) => new THREE.Raycaster(new THREE.Vector3(1, 0, z), new THREE.Vector3(-1, 0, 0)).intersectObject(mesh)[0].point.x;
    expect(width(0.45)).toBeLessThan(width(0.05));
});

it('bends by distance along a nonuniform stroke without detaching the root', () => {
    const stroke = [0, 0.1, 0.5, 1].map((x) => ({ x, y: 0, z: 1 }));
    const bent = bend(stroke, { x: 1, y: 1, z: 1 });
    expect(bent[0]).toEqual({ x: 0, y: 0, z: 1 });
    expect(bent[1].y).toBeGreaterThan(0);
    expect(bent[1].y).toBeLessThan(0.2);
    expect(bent[2].y).toBeGreaterThan(bent[1].y);
    expect(bent[3]).toEqual({ x: 2, y: 1, z: 2 });
    expect(stroke[3].y).toBe(0);
});

function expectClosed(geometry: THREE.BufferGeometry) {
    const edges = new Set<string>();
    const positions = geometry.getAttribute('position');
    const index = geometry.index!;
    const neighbours: number[][] = Array.from({ length: positions.count }, () => []);
    expect(index.count).toBeGreaterThan(0);
    expect([...positions.array].every(Number.isFinite)).toBe(true);
    for (let i = 0; i < index.count; i++) {
        const from = index.getX(i);
        const to = index.getX(i % 3 === 2 ? i - 2 : i + 1);
        if (from === to || edges.has(`${from},${to}`)) {
            throw Error('Degenerate or duplicated edge');
        }
        neighbours[from].push(to);
        edges.add(`${from},${to}`);
    }
    const reached = new Set([0]);
    for (const vertex of reached) {
        for (const neighbour of neighbours[vertex]) {
            reached.add(neighbour);
        }
    }
    expect(reached.size).toBe(positions.count);
    for (const edge of edges) {
        if (!edges.has(edge.split(',').reverse().join(','))) {
            throw Error('Open seam');
        }
    }
}

it('leaves a near-flat loop too thin for the body grid as an editable stroke', () => {
    const sliver = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 0.02 }, { x: 0, y: 0.02 }, { x: 0, y: 0 }];
    expect(outlineFrom(sliver, 0.15)).toBeUndefined();
});

it('never splits a two-lobed drawing into disconnected shells when its neck falls between samples', () => {
    for (const top of [0.061, 0.25]) {
        const stroke = [
            [-2, -1],
            [-0.5, -1],
            [-0.5, 0.001],
            [0.5, 0.001],
            [0.5, -1],
            [2, -1],
            [2, 1],
            [0.5, 1],
            [0.5, top],
            [-0.5, top],
            [-0.5, 1],
            [-2, 1],
            [-2, -1]
        ].map(([x, y]) => ({ x, y }));
        const outline = outlineFrom(stroke, 0.15);
        if (!outline) {
            expect(top).toBe(0.061);
            continue;
        }
        const body = new ClayBody(outline, 1);
        expectClosed(body.geometry);
        expect(body.surface(0, 0.03)).toBeGreaterThan(0);
    }
});

it('pulls the original outline without splitting the closing point or erasing the far side', () => {
    const start = { x: -1, y: -1 };
    const raw = [...elbow, start];
    const changed = pullOutline(raw, start, { x: -1.8, y: -1.4 });
    expect(changed[0]).toEqual(changed.at(-1));
    expect(changed[0].x).toBeCloseTo(-1.8);
    expect(changed[4]).toEqual(elbow[4]);
    expect(raw[0]).toEqual(start);
    expect(outlineFrom(changed, .2)).toBeDefined();
});

it('keeps the line when a continuation misses both ends', () => {
    expect(startPath(elbow, { x: 0, y: 0 }, .2)).toBeUndefined();
});

it('finds independent front and rear surfaces on a sculpted body', () => {
    const from = { x: 1, y: -.5, z: 0 };
    const stroke = { from, to: { ...from, z: 1.4 }, radius: .25, cut: false };
    const solid = new ClayBody(elbow, 1, [stroke]);
    expect(solid.surface(1, -.5)).toBeGreaterThan(1.5);
    expect(solid.surface(1, -.5, true)).toBeCloseTo(-new ClayBody(elbow, 1).surface(1, -.5)!, 1);
});
