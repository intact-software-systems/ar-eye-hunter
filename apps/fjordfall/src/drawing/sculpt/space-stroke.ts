import type { BlockGrid } from '../../layers/block-projections.ts';
import type { Drawing } from '../../layers/drawing-layers.ts';
import { lockedDrawingBlocks } from '../../layers/locked-drawing-blocks.ts';
import { movesIndependently } from '../../parts/animation.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import {
    adjacentCell,
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH,
    resolveFaceInk,
    type Volume
} from '../extrusion.ts';
import { applyShape } from './apply-shape.ts';
import { visibleSurface } from './block-stroke.ts';
import { connectedLine } from './silhouette-path.ts';

export interface SpaceGuide extends BlockGrid {
    readonly item: WorldObject;
    readonly volume: Volume;
    readonly anchor: number;
    readonly axis: 'Up' | 'Across';
    readonly protectedBlock: (block: number) => string;
}

function protection(item: WorldObject, volume: Volume, source?: Drawing) {
    const locked = lockedDrawingBlocks(source, item, volume.cells);
    const parts = new Set<number>();
    for (const part of item.parts ?? []) {
        if (part.locked || part.hidden || movesIndependently(part)) {
            for (const block of part.blocks) {
                parts.add(block);
            }
        }
    }
    return (block: number) => {
        if (parts.has(block)) {
            return 'Choose a spot away from moving, hidden or locked parts.';
        }
        if (locked(block)) {
            return 'Unlock the drawing layer first.';
        }
        return '';
    };
}

interface AnchorPick {
    readonly item: WorldObject;
    readonly block: number;
    readonly axis: SpaceGuide['axis'];
    readonly source?: Drawing;
}

export function spaceGuide({ item, block, axis, source }: AnchorPick): SpaceGuide | string {
    const volume = computeVolume(item.sketch);
    const visible = visibleSurface(volume, item.parts ?? []);
    if (!visible.cells[block]) {
        return 'Pick a visible block.';
    }
    for (let i = block + AREA; i < visible.cells.length; i += AREA) {
        if (visible.cells[i]) {
            return 'Pick a visible block.';
        }
    }
    const protectedBlock = protection(item, volume, source);
    const issue = protectedBlock(block);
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
        point === anchor ? 4 : visible.cells[i] ? 3 : i < volume.cells.length ? 2 : 1
    );
    return { item, volume, axis, protectedBlock, width: MAX_DEPTH, height, blocks, inks, anchor };
}

function* path(guide: SpaceGuide, points: readonly number[]) {
    // connectedLine crosses one face at a time on the drawing grid.
    const pixel = (i: number) => i % guide.width + Math.floor(i / guide.width) * GRID_SIZE;
    let from = pixel(guide.anchor);
    for (const point of points) {
        const to = pixel(point);
        for (const step of connectedLine(from, to)) {
            yield guide.blocks[step % GRID_SIZE + Math.floor(step / GRID_SIZE) * guide.width];
        }
        from = to;
    }
}

export type Section = 'Line' | 'Ribbon' | 'Taper';

function sweep(guide: SpaceGuide, points: readonly number[], section: Section) {
    const spine = new Set<number>();
    let previous = guide.blocks[guide.anchor];
    spine.add(previous);
    for (const block of path(guide, points)) {
        if (previous === block) {
            continue;
        }
        if (spine.has(block)) {
            return 'The path crosses itself. Draw a wider bend.';
        }
        spine.add(block);
        previous = block;
    }
    const blocks: number[] = [];
    const stride = guide.axis === 'Up' ? 1 : GRID_SIZE;
    let index = 0;
    for (const block of spine) {
        if (index++ === 0) {
            continue;
        }
        const radius = section === 'Ribbon' ? 1 : Math.round(2 * (spine.size - index) / Math.max(1, spine.size - 2));
        const coordinate = Math.floor(block / stride) % GRID_SIZE;
        if (coordinate < radius || coordinate + radius >= GRID_SIZE) {
            return 'Too wide at the edge. Try Line or change anchor.';
        }
        for (let offset = -radius; offset <= radius; offset++) {
            blocks.push(block + offset * stride);
        }
    }
    return blocks;
}

export function computeSpaceStroke(
    guide: SpaceGuide,
    points: readonly number[],
    section: Section = 'Line'
): WorldObject | string {
    const { item, volume, blocks, anchor, protectedBlock } = guide;
    if (!points.length || points.some((point) => !Number.isInteger(point) || point < 0 || point >= blocks.length)) {
        return 'Stay inside the depth guide.';
    }
    const next = new Uint8Array(AREA * MAX_DEPTH);
    next.set(volume.cells);
    // The anchor picker always shows the drawing's +Z face.
    const ink = resolveFaceInk(volume, blocks[anchor], 5);
    let depth = item.sketch.depth;
    let added = 0;
    const stroke = section === 'Line' ? path(guide, points) : sweep(guide, points, section);
    if (typeof stroke === 'string') {
        return stroke;
    }
    for (const block of stroke) {
        if (next[block]) {
            const issue = protectedBlock(block);
            if (issue) {
                return issue;
            }
            continue;
        }
        for (let face = 0; face < 6; face++) {
            const neighbour = adjacentCell(block, face);
            const issue = volume.cells[neighbour] && protectedBlock(neighbour);
            if (issue) {
                return issue;
            }
        }
        added++;
        next[block] = ink;
        depth = Math.max(depth, Math.floor(block / AREA) + 1);
    }
    if (!added) {
        return 'Draw into empty space. Try an edge or reduce Depth first.';
    }
    const result = applyShape(guide, next.subarray(0, depth * AREA));
    return result.error || result.item;
}
