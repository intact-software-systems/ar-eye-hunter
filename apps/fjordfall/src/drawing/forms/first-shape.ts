import type { Drawing } from '../../layers/drawing-layers.ts';
import { originalStarter } from '../../layers/editable-starters.ts';
import {
    AREA,
    DEFAULT_DEPTH,
    GRID_SIZE,
    MAX_DEPTH,
    type Sketch
} from '../extrusion.ts';
import { computeDrawnProfile, largestBody } from './compute-drawn-profile.ts';
import { canAdjustOutlineDepth, computeRoundDepth } from './outline-volume.ts';
import { computeRoundSections, computeSectionTrim } from './round-sections.ts';
import { taperAccents } from './taper-accents.ts';

// A long exposed right angle is stronger evidence of a deliberate hard edge than
// the little steps along a hand-drawn curve. Never wrap a run onto another row.
function hasAngularOutline(body: ReadonlySet<number>) {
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
    let corner: number | undefined;
    for (const pixel of body) {
        if (edge(pixel, 1, 1) || edge(pixel, -1, 1) || edge(pixel, 1, -1) || edge(pixel, -1, -1)) {
            if (corner !== undefined) {
                return true;
            }
            corner = pixel;
        }
    }
    if (corner === undefined) {
        return false;
    }
    // A right triangle has only one square corner, but both legs span the whole drawing.
    const x = corner % GRID_SIZE;
    const y = Math.floor(corner / GRID_SIZE);
    return [...body].every((pixel) => filled(pixel % GRID_SIZE, y) && filled(x, Math.floor(pixel / GRID_SIZE)));
}

export function firstShape(drawing: Drawing, block: Sketch): Sketch {
    if (
        block.depth !== DEFAULT_DEPTH || block.faceInks || block.faceFinishes || Object.keys(block.overrides).length ||
        !canAdjustOutlineDepth(drawing)
    ) {
        return block;
    }
    return computeFirstProfile(block, undefined) ?? block;
}

export function computeFirstProfile(block: Sketch, requestedDepth: number | undefined): Sketch | undefined {
    const starter = originalStarter(block.grid);
    if (starter && requestedDepth === undefined) {
        return;
    }
    const body = largestBody(block.grid);
    const profile = computeDrawnProfile(block, body, requestedDepth ?? MAX_DEPTH);
    if (profile) {
        return profile;
    }
    if (starter || !body.size || hasAngularOutline(body)) {
        return;
    }

    const sections = computeRoundSections(block.grid);
    const naturalDepth = computeRoundDepth(sections);
    if (naturalDepth === 1 && requestedDepth === undefined) {
        return { ...block, depth: 1 };
    }
    if (naturalDepth <= DEFAULT_DEPTH) {
        return;
    }
    const depth = requestedDepth ?? naturalDepth;
    const { widths, diameter } = sections;
    const overrides: Record<number, number> = {};
    for (const [pixel, ink] of block.grid.entries()) {
        if (!ink) {
            continue;
        }
        const trim = computeSectionTrim({ width: widths[pixel], diameter }, depth, undefined);
        for (let z = 0; z < trim; z++) {
            overrides[pixel + z * AREA] = 0;
            overrides[pixel + (depth - 1 - z) * AREA] = 0;
        }
    }
    return taperAccents({ ...block, depth, overrides }, body);
}
