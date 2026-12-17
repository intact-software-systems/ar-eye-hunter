import type { Drawing } from '../../layers/drawing-layers.ts';
import { lockedDrawingBlocks } from '../../layers/locked-drawing-blocks.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { computeStroke } from '../board/stroke.ts';
import { AREA, computeVolume, GRID_SIZE } from '../extrusion.ts';
import { applyShape } from './apply-shape.ts';
import { visibleSurface } from './block-stroke.ts';
import { extendSilhouette } from './silhouette-path.ts';
import { warpSilhouette } from './warp-silhouette.ts';

export const silhouetteTools = ['Pinch', 'Stretch', 'Bend', 'Cut', 'Punch', 'Join'] as const;
export interface SilhouetteEdit {
    readonly tool: typeof silhouetteTools[number];
    readonly points: readonly number[];
    readonly size: number;
}

export interface Silhouette {
    readonly original: Uint8Array;
    readonly cells: Uint8Array;
    readonly next: Uint8Array;
    readonly edit: SilhouetteEdit;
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
    if (tool === 'Pinch' || tool === 'Bend') {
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
