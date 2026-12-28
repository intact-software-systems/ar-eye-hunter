import type { Drawing } from '../../../layers/drawing-layers.ts';
import { lockedDrawingBlocks, lockedDrawingNotice } from '../../../layers/locked-drawing-blocks.ts';
import {
    projectBlocks,
    resolveDrawingSide,
    type BlockGrid
} from '../../../layers/projection/block-projections.ts';
import type { WorldObject } from '../../../world/fjord-world.ts';
import { computeStroke } from '../../board/stroke.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH
} from '../../extrusion.ts';
import { computeThicknessSelection } from '../../thickness-selection.ts';
import { applyShape } from '../apply-shape.ts';
import { visibleSurface } from '../block-stroke.ts';
import { extendSilhouette } from './extend-silhouette.ts';
import { warpSilhouette } from './warp-silhouette.ts';

export const silhouetteTools = [
    'Raise patch',
    'Pinch',
    'Stretch',
    'Bend',
    'Squash',
    'Curl',
    'Cut',
    'Punch',
    'Join'
] as const;
export interface SilhouetteEdit {
    readonly tool: typeof silhouetteTools[number];
    readonly points: readonly number[];
    readonly size: number;
    readonly flare?: true;
}

export interface Silhouette {
    readonly original: Uint8Array;
    readonly cells: Uint8Array;
    readonly next: Uint8Array;
    readonly edit: SilhouetteEdit;
}

// Include blank space around the projected model so a stroke can extend past its bounds.
export function drawingGrid(item: WorldObject): BlockGrid {
    const side = projectBlocks(item)[resolveDrawingSide(item.forward)];
    const blocks = Array<number>(AREA).fill(-1);
    const inks = Array<number>(AREA).fill(0);
    side.blocks.forEach((block, index) => {
        if (block >= 0) {
            blocks[block % AREA] = block;
            inks[block % AREA] = side.inks[index];
        }
    });
    return { width: GRID_SIZE, height: GRID_SIZE, blocks, inks };
}

function raisePatch(item: WorldObject, { points, size }: SilhouetteEdit, source?: Drawing) {
    const { blocks, inks } = drawingGrid(item);
    const start = points[0];
    const pixels = computeThicknessSelection(inks, [], { mode: 'Pick', start, end: start });
    if (!pixels.length) {
        return 'Tap a patch of colour to raise it.';
    }
    const volume = computeVolume(item.sketch);
    const locked = lockedDrawingBlocks(source, item, volume.cells);
    const moving = new Set(item.parts?.flatMap((part) => part.blocks));
    const next = new Uint8Array(MAX_DEPTH * AREA);
    next.set(volume.cells);
    let depth = item.sketch.depth;
    for (const pixel of pixels) {
        const top = blocks[pixel];
        if (locked(top)) {
            return lockedDrawingNotice;
        }
        if (moving.has(top)) {
            return 'Pick a patch outside the moving part.';
        }
        // Grow from the visible surface, preserving the existing relief under the patch.
        for (let step = 1; step <= size && top + step * AREA < next.length; step++) {
            const block = top + step * AREA;
            if (next[block]) {
                return 'Show the hidden part before raising this patch.';
            }
            next[block] = inks[pixel];
            depth = Math.max(depth, Math.floor(block / AREA) + 1);
        }
    }
    const result = applyShape({ item, volume, locked }, next.subarray(0, depth * AREA));
    return result.error || (result.item === item ? 'This patch is already at full depth.' : result.item);
}

export function computeSilhouette(item: WorldObject, edit: SilhouetteEdit, source?: Drawing): WorldObject | string {
    const { points, size } = edit;
    if (!points.length) {
        return item;
    }
    if (
        !Number.isInteger(size) || size < 1 || size > GRID_SIZE ||
        points.some((i) => !Number.isInteger(i) || i < 0 || i >= AREA)
    ) {
        return 'Stay inside the drawing grid.';
    }
    if (edit.tool === 'Raise patch') {
        return raisePatch(item, edit, source);
    }
    const volume = computeVolume(item.sketch);
    const cells = volume.cells;
    const next = cells.slice();
    const visible = visibleSurface(volume, item.parts ?? []);
    const issue = reshape({ original: cells, cells: visible.cells, next, edit });
    if (issue) {
        return issue;
    }
    const result = applyShape({ item, volume, locked: lockedDrawingBlocks(source, item, cells) }, next);
    return result.error || result.item;
}

function reshape(input: Silhouette) {
    const { edit, next } = input;
    const { tool, size, points } = edit;
    if (tool === 'Stretch' || tool === 'Join') {
        return extendSilhouette(input);
    }
    if (tool === 'Pinch' || tool === 'Bend' || tool === 'Squash' || tool === 'Curl') {
        return warpSilhouette(input);
    }
    const path = tool === 'Punch' ? [points[points.length - 1]] : points;
    const mask = computeStroke(Array(AREA).fill(0), { tool: 'Brush', points: path, size, round: true, ink: 1 });
    for (let block = 0; block < next.length; block++) {
        if (mask[block % AREA]) {
            next[block] = 0;
        }
    }
}
