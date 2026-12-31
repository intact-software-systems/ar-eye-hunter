import { AREA, GRID_SIZE, MAX_DEPTH } from '../../extrusion.ts';
import { connectedLine } from '../connected-line.ts';

export function computePull(points: readonly number[]) {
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

function* sphere(block: number, radius: number) {
    const x = block % GRID_SIZE;
    const row = Math.floor(block % AREA / GRID_SIZE);
    const z = Math.floor(block / AREA);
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
