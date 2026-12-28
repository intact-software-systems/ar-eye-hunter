import type { Drawing } from '../../layers/drawing-layers.ts';
import { originalStarter } from '../../layers/editable-starters.ts';
import {
    DEFAULT_DEPTH,
    GRID_SIZE,
    type Sketch
} from '../extrusion.ts';
import { floodPixels } from '../outline-regions.ts';
import { canAdjustOutlineDepth, computeRoundDepth } from './outline-volume.ts';
import { roundSketch } from './round-sketch.ts';
import { taperAccents } from './taper-accents.ts';

// Judge the main body across paint colours so detached accents cannot flatten it.
function largestBody(grid: readonly number[]) {
    const seen = new Set<number>();
    let largest = new Set<number>();
    for (const [pixel, ink] of grid.entries()) {
        if (!ink || seen.has(pixel)) {
            continue;
        }
        const body = floodPixels([pixel], (i) => Boolean(grid[i]));
        for (const member of body) {
            seen.add(member);
        }
        if (body.size > largest.size) {
            largest = body;
        }
    }
    return largest;
}

// A long exposed right angle is stronger evidence of a deliberate hard edge than
// the little steps along a hand-drawn curve. Never wrap a run onto another row.
function hasSquareCorner(body: ReadonlySet<number>) {
    function filled(x: number, y: number) {
        return x >= 0 && x < GRID_SIZE && body.has(y * GRID_SIZE + x);
    }
    function edge(pixel: number, dx: number, dy: number) {
        const x = pixel % GRID_SIZE;
        const y = Math.floor(pixel / GRID_SIZE);
        for (let i = 0; i < 5; i++) {
            if (
                !filled(x + i * dx, y) || filled(x + i * dx, y - dy) ||
                !filled(x, y + i * dy) || filled(x - dx, y + i * dy)
            ) {
                return false;
            }
        }
        return true;
    }
    for (const pixel of body) {
        if (edge(pixel, 1, 1) || edge(pixel, -1, 1) || edge(pixel, 1, -1) || edge(pixel, -1, -1)) {
            return true;
        }
    }
    return false;
}

export function firstShape(drawing: Drawing, block: Sketch): Sketch {
    if (
        block.depth !== DEFAULT_DEPTH || block.faceInks || block.faceFinishes || Object.keys(block.overrides).length ||
        !canAdjustOutlineDepth(drawing) || originalStarter(block.grid)
    ) {
        return block;
    }
    const body = largestBody(block.grid);
    if (!body.size || hasSquareCorner(body)) {
        return block;
    }
    const depth = computeRoundDepth(block.grid);
    if (depth === 1) {
        return { ...block, depth };
    }
    if (depth <= block.depth) {
        return block;
    }
    return taperAccents(roundSketch({ ...block, depth }), body);
}
