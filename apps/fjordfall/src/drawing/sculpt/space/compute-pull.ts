import {
    AREA,
    GRID_SIZE,
    MAX_DEPTH
} from '../../extrusion.ts';
import { connectedLine } from '../connected-line.ts';

export function computePull(samples: readonly number[], steady: boolean) {
    const points = steady && samples.length >= 5 ? computeSteadyCurl(samples) : samples;
    if (typeof points === 'string') {
        return points;
    }
    const path = new Map<number, number>();
    let length = 0;
    for (let i = 1; i < points.length; i++) {
        for (const block of connectedLine(points[i - 1], points[i])) {
            if (block === points[i - 1]) {
                continue;
            }
            if (++length > AREA * MAX_DEPTH) {
                return 'Try a shorter stroke.';
            }
            // The first pass is widest wherever the arm crosses itself.
            if (!path.has(block)) {
                path.set(block, length);
            }
        }
    }
    if (!length) {
        return 'Drag away from the painted surface.';
    }
    const blocks = new Set<number>();
    path.set(points[0], 0);
    for (const [block, distance] of path) {
        const radius = 2.65 - 1.55 * distance / length;
        for (const cell of sphere(block, radius)) {
            blocks.add(cell);
        }
    }
    return blocks;
}

export function toPullCoordinates(block: number) {
    return [block % GRID_SIZE, Math.floor(block % AREA / GRID_SIZE), Math.floor(block / AREA)];
}

function computeSteadyCurl(samples: readonly number[]) {
    const positions = samples.map(toPullCoordinates);
    const tiny = positions.every((position) =>
        position.every((value, axis) => Math.abs(value - positions[0][axis]) < 4)
    );
    if (tiny) {
        return samples;
    }
    let length = 0;
    for (let i = 1; i < positions.length; i++) {
        // Each axis crossing costs a step even if a tremor disappears from the final path.
        for (let axis = 0; axis < 3; axis++) {
            length += Math.abs(positions[i][axis] - positions[i - 1][axis]);
        }
        if (length > AREA * MAX_DEPTH) {
            return 'Try a shorter stroke.';
        }
    }

    const points = samples.slice();
    for (let i = 1; i < positions.length - 1; i++) {
        const backtrack = samples[i - 2] === samples[i];
        positions[i] = computeSteadySample(positions, i, backtrack);
        const [x, row, z] = positions[i];
        points[i] = x + GRID_SIZE * row + AREA * z;
    }
    return points;
}

function computeSteadySample(positions: readonly number[][], i: number, backtrack: boolean) {
    const previous = positions[i - 1];
    const current = positions[i];
    const next = positions[i + 1];
    if (current.some((value, axis) => Math.abs(value - previous[axis]) > 2 || Math.abs(value - next[axis]) > 2)) {
        return current;
    }
    const advancing = current.some((value, axis) => (value - previous[axis]) * (next[axis] - value) > 0);
    return current.map((value, axis) => {
        const baseline = previous[axis];
        if (baseline !== next[axis] || Math.abs(value - baseline) !== 1) {
            return value;
        }
        // Require support beyond the immediate neighbours so a bend keeps its tip.
        const sustained = positions[i - 2]?.[axis] === baseline || positions[i + 2]?.[axis] === baseline;
        const alternating = advancing && positions[i + 3]?.[axis] === baseline;
        return sustained || alternating || backtrack ? baseline : value;
    });
}

function* sphere(block: number, radius: number) {
    const [x, row, z] = toPullCoordinates(block);
    const span = Math.floor(radius);
    for (let depth = Math.max(0, z - span); depth <= Math.min(MAX_DEPTH - 1, z + span); depth++) {
        for (let y = Math.max(0, row - span); y <= Math.min(GRID_SIZE - 1, row + span); y++) {
            const remaining = radius ** 2 - (depth - z) ** 2 - (y - row) ** 2;
            if (remaining < 0) {
                continue;
            }
            const width = Math.floor(Math.sqrt(remaining));
            for (let column = Math.max(0, x - width); column <= Math.min(GRID_SIZE - 1, x + width); column++) {
                yield depth * AREA + y * GRID_SIZE + column;
            }
        }
    }
}
