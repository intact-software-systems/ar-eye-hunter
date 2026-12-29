import * as THREE from 'three';

import type { Point } from './clay.ts';

interface Sample extends Point {
    readonly distance: number;
    readonly index: number;
}

interface Grid {
    readonly samples: readonly Sample[];
    readonly stride: number;
    readonly spacing: number;
}

export function computeClayShell(outline: readonly Point[], fullness: number): ClayShell {
    const grid = computeGrid(outline);
    const heights = computeHeights(grid.samples, grid.stride, grid.spacing);
    const shell = new ClayShell(grid.samples.length);
    for (const sample of grid.samples) {
        const { index, distance } = sample;
        if (distance > 0) {
            shell.addPair(sample, fullness * Math.sqrt(heights[index]) * 0.8);
        }
    }
    const { samples, stride } = grid;
    for (let i = 0; i < samples.length - stride - 1; i++) {
        if ((i + 1) % stride !== 0) {
            shell.clip(samples[i], samples[i + 1], samples[i + stride]);
            shell.clip(samples[i + stride + 1], samples[i + stride], samples[i + 1]);
        }
    }
    return shell;
}

function computeGrid(outline: readonly Point[]): Grid {
    const xs = outline.map((p) => p.x);
    const ys = outline.map((p) => p.y);
    const left = Math.min(...xs);
    const bottom = Math.min(...ys);
    const width = Math.max(...xs) - left;
    const height = Math.max(...ys) - bottom;
    const spacing = Math.max(width, height) / 64;
    const stride = Math.ceil(width / spacing) + 3;
    const rows = Math.ceil(height / spacing) + 3;
    const samples: Sample[] = [];
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < stride; col++) {
            const x = left + (col - 1) * spacing;
            const y = bottom + (row - 1) * spacing;
            const distance = computeDistance(outline, x, y);
            // Keep grid corners off the zero contour so a cut edge has exactly one rim vertex.
            samples.push({
                index: samples.length,
                x,
                y,
                distance: Math.abs(distance) < spacing * 0.001 ? -spacing * 0.001 : distance
            });
        }
    }
    return { samples, stride, spacing };
}

function computeDistance(outline: readonly Point[], x: number, y: number) {
    let inside = false;
    let squared = Infinity;
    let a = outline[outline.length - 1];
    for (const b of outline) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if ((a.y > y) !== (b.y > y) && x < a.x + dx * (y - a.y) / dy) {
            inside = !inside;
        }
        const t = THREE.MathUtils.clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        squared = Math.min(squared, (x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2);
        a = b;
    }
    return (inside ? 1 : -1) * Math.sqrt(squared);
}

function computeHeights(samples: readonly Sample[], stride: number, spacing: number) {
    const inside = samples.filter((p) => p.distance > 0);
    const radius = Math.max(...inside.map((p) => p.distance));
    const heights = new Float64Array(samples.length);
    for (const { index, distance } of inside) {
        heights[index] = distance * (2 * radius - distance);
    }
    // Relax squared height towards a dome, keeping zero height at the interpolated rim.
    const offsets = [-1, 1, -stride, stride];
    const weights = new Float64Array(samples.length);
    for (const { index, distance } of inside) {
        let weight = 4;
        for (const offset of offsets) {
            weight += Math.max(0, -samples[index + offset].distance / distance);
        }
        weights[index] = 1 / weight;
    }
    for (let pass = 0; pass < 60; pass++) {
        for (const { index: i } of inside) {
            heights[i] =
                (heights[i - 1] + heights[i + 1] + heights[i - stride] + heights[i + stride] + 4 * spacing * spacing) *
                weights[i];
        }
    }
    return heights;
}

class ClayShell {
    readonly positions: number[] = [];
    readonly faces: number[] = [];
    private readonly front: number[] = [];
    private readonly back: number[] = [];
    private readonly rim = new Map<number, number>();
    private readonly gridSize: number;

    constructor(gridSize: number) {
        this.gridSize = gridSize;
    }

    addPair({ index, x, y }: Sample, z: number) {
        const vertex = this.positions.length / 3;
        this.front[index] = vertex;
        this.back[vertex] = vertex + 1;
        this.positions.push(x, y, z, x, y, -z);
    }

    clip(a: Sample, b: Sample, c: Sample) {
        if (a.distance < 0 && b.distance < 0 && c.distance < 0) {
            return;
        }
        const polygon: number[] = [];
        this.appendEdge(a, b, polygon);
        this.appendEdge(b, c, polygon);
        this.appendEdge(c, a, polygon);
        for (let i = 2; i < polygon.length; i++) {
            const first = polygon[0];
            const second = polygon[i - 1];
            const third = polygon[i];
            this.faces.push(first, second, third, this.back[first], this.back[third], this.back[second]);
        }
    }

    private appendEdge(a: Sample, b: Sample, polygon: number[]) {
        if (a.distance > 0) {
            polygon.push(this.front[a.index]);
        }
        if ((a.distance > 0) === (b.distance > 0)) {
            return;
        }
        const key = Math.min(a.index, b.index) * this.gridSize + Math.max(a.index, b.index);
        let vertex = this.rim.get(key);
        if (vertex === undefined) {
            vertex = this.positions.length / 3;
            this.rim.set(key, vertex);
            this.back[vertex] = vertex;
            const t = a.distance / (a.distance - b.distance);
            this.positions.push(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, 0);
        }
        polygon.push(vertex);
    }
}

export function hasConnectedInterior(outline: readonly Point[]): boolean {
    const { samples, stride } = computeGrid(outline);
    const inside = samples.filter((sample) => sample.distance > 0);
    if (!inside.length) {
        return false;
    }
    // The two triangles in each cell share the descending diagonal.
    const offsets = [-1, 1, -stride, stride, 1 - stride, stride - 1];
    const connected = new Set([inside[0].index]);
    for (const index of connected) {
        for (const offset of offsets) {
            if (samples[index + offset].distance > 0) {
                connected.add(index + offset);
            }
        }
    }
    return connected.size === inside.length;
}
