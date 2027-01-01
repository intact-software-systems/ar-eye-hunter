import type { Drawing } from '../../layers/drawing-layers.ts';
import { originalStarter } from '../../layers/editable-starters.ts';
import {
    DEFAULT_DEPTH,
    GRID_SIZE,
    MAX_DEPTH,
    type Sketch
} from '../extrusion.ts';
import { computeDrawnProfile, largestBody } from './compute-drawn-profile.ts';
import { canAdjustOutlineDepth, computeRoundDepth } from './outline-volume.ts';
import { roundSketch } from './round-sketch.ts';
import { taperAccents } from './taper-accents.ts';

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
    const profile = computeDrawnProfile(block, body, MAX_DEPTH);
    if (profile) {
        return profile;
    }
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
