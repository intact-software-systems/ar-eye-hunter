import type { Drawing } from '../../../layers/drawing-layers.ts';
import { lockedDrawingBlocks } from '../../../layers/locked-drawing-blocks.ts';
import type { BlockGrid } from '../../../layers/projection/block-projections.ts';
import { movesIndependently } from '../../../parts/animation/animation.ts';
import type { WorldObject } from '../../../world/fjord-world.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH,
    type Volume
} from '../../extrusion.ts';
import { visibleSurface } from '../block-stroke.ts';

export interface SpaceDrawing {
    readonly item: WorldObject;
    readonly volume: Volume;
    readonly protectedBlock: (block: number) => string;
}

export interface SpaceGuide extends BlockGrid, SpaceDrawing {
    readonly anchor: number;
    readonly axis: 'Up' | 'Across';
}

interface AnchorPick {
    readonly item: WorldObject;
    readonly block: number;
    readonly axis: SpaceGuide['axis'];
    readonly source?: Drawing;
}

export function createSpaceDrawing(item: WorldObject, source: Drawing | undefined): SpaceDrawing {
    const volume = computeVolume(item.sketch);
    const locked = lockedDrawingBlocks(source, item, volume.cells);
    const parts = new Set<number>();
    for (const part of item.parts ?? []) {
        if (part.locked || part.hidden || movesIndependently(part)) {
            for (const block of part.blocks) {
                parts.add(block);
            }
        }
    }
    function protectedBlock(block: number) {
        if (parts.has(block)) {
            return 'Choose a spot away from moving, hidden or locked parts.';
        }
        if (locked(block)) {
            return 'Unlock the drawing layer first.';
        }
        return '';
    }
    return { item, volume, protectedBlock };
}

export function spaceGuide({ item, block, axis, source }: AnchorPick): SpaceGuide | string {
    const drawing = createSpaceDrawing(item, source);
    const visible = visibleSurface(drawing.volume, item.parts ?? []);
    if (!visible.cells[block]) {
        return 'Pick a visible block.';
    }
    for (let i = block + AREA; i < visible.cells.length; i += AREA) {
        if (visible.cells[i]) {
            return 'Pick a visible block.';
        }
    }
    const issue = drawing.protectedBlock(block);
    if (issue) {
        return issue;
    }
    const height = 17;
    const vertical = axis === 'Up';
    const stride = vertical ? GRID_SIZE : 1;
    const coordinate = vertical ? Math.floor(block % AREA / GRID_SIZE) : block % GRID_SIZE;
    const first = Math.max(0, Math.min(GRID_SIZE - height, coordinate - 8));
    const origin = block % AREA + (first - coordinate) * stride;
    const blocks = Array.from(
        { length: MAX_DEPTH * height },
        (_, point) => origin + Math.floor(point / MAX_DEPTH) * stride + point % MAX_DEPTH * AREA
    );
    const anchor = blocks.indexOf(block);
    // Ghost section in grey, reserved layers in blue, anchor in gold.
    const inks = blocks.map((i, point) =>
        point === anchor ? 4 : visible.cells[i] ? 3 : i < drawing.volume.cells.length ? 2 : 1
    );
    return { ...drawing, axis, width: MAX_DEPTH, height, blocks, inks, anchor };
}
