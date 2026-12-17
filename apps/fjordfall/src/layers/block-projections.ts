import { computeStroke } from '../drawing/board/stroke.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE,
    resolveFaceInk,
    type Volume
} from '../drawing/extrusion.ts';
import {
    remapPull,
    visibleSurface,
    type BlockStroke
} from '../drawing/sculpt/block-stroke.ts';
import { sculptSurface } from '../drawing/sculpt/sculpt-surface.ts';
import { paintFaces } from '../materials/face-paint.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Drawing } from './drawing-layers.ts';
import { lockedDrawingBlocks } from './locked-drawing-blocks.ts';

export const horizontalSides = ['Front', 'Right', 'Back', 'Left'] as const;
export const sides = ['Front', 'Right', 'Top', 'Back', 'Left', 'Bottom'] as const;
export interface BlockGrid {
    readonly inks: readonly number[];
    readonly width: number;
    readonly height: number;
    readonly blocks: readonly number[];
}
export interface BlockProjection extends BlockGrid {
    readonly face: number;
    readonly visible: Volume;
    readonly volume: Volume;
}
export interface ProjectionEdit {
    readonly source?: Drawing;
    readonly action: 'Paint' | 'Face' | 'Clear face' | 'Raise' | 'Remove';
    readonly points: readonly number[];
    readonly ink: number;
}

// Horizontal index zero looks at the drawing's +Z face. The default front looks at −Z.
function computeHorizontalIndex(forward: number, turn: number) {
    return (forward + 2 + turn) % horizontalSides.length;
}

export function resolveDrawingSide(forward: number) {
    return horizontalSides.find((_, turn) => computeHorizontalIndex(forward, turn) === 0)!;
}

interface ProjectionAxis {
    readonly length: number;
    readonly at: (block: number) => number;
}

export function projectBlocks(item: WorldObject) {
    const volume = computeVolume(item.sketch);
    const visible = visibleSurface(volume, item.parts ?? []);
    const { minX, maxX, minRow, maxRow, minZ, maxZ } = volume;
    const horizontal = [
        { face: 5, length: maxX - minX + 1, at: (block: number) => block % GRID_SIZE - minX },
        { face: 1, length: maxZ - minZ + 1, at: (block: number) => maxZ - Math.floor(block / AREA) },
        { face: 4, length: maxX - minX + 1, at: (block: number) => maxX - block % GRID_SIZE },
        { face: 0, length: maxZ - minZ + 1, at: (block: number) => Math.floor(block / AREA) - minZ }
    ];
    const upright = {
        length: maxRow - minRow + 1,
        at: (block: number) => Math.floor(block % AREA / GRID_SIZE) - minRow
    };
    const [front, right, back, left] = horizontalSides.map((_, turn) =>
        horizontal[computeHorizontalIndex(item.forward, turn)]
    );
    function project(across: ProjectionAxis, down: ProjectionAxis, face: number): BlockProjection {
        const width = across.length;
        const height = down.length;
        const blocks = Array<number>(width * height).fill(-1);
        // Block indices increase along every axis. Negative faces keep the first hit and positive faces take the last.
        for (let i = 0; i < visible.cells.length; i++) {
            if (!visible.cells[i]) {
                continue;
            }
            const row = down.at(i);
            const index = row * width + across.at(i);
            if (blocks[index] < 0 || face % 2) {
                blocks[index] = i;
            }
        }
        const inks = blocks.map((block) => block < 0 ? 0 : resolveFaceInk(visible, block, face));
        return { width, height, face, blocks, visible, volume, inks };
    }
    return {
        Front: project(front, upright, front.face),
        Right: project(right, upright, right.face),
        Back: project(back, upright, back.face),
        Left: project(left, upright, left.face),
        Top: project(front, left, 2),
        Bottom: project(front, right, 3)
    };
}

function computeProjectionHits({ width, face, blocks }: BlockProjection, edit: ProjectionEdit) {
    const points = edit.points.map((p) => p % width + Math.floor(p / width) * GRID_SIZE);
    const mask = computeStroke(Array(AREA).fill(0), { tool: 'Pencil', points, ink: 1 });
    return blocks.flatMap((block, i) =>
        block >= 0 && mask[i % width + Math.floor(i / width) * GRID_SIZE] ? [{ block, face }] : []
    );
}

export function editProjection(item: WorldObject, view: BlockProjection, edit: ProjectionEdit): WorldObject | string {
    const { volume, visible } = view;
    const hits = computeProjectionHits(view, edit);
    if (!hits.length) {
        return item;
    }
    if (edit.action === 'Face' || edit.action === 'Clear face') {
        const locked = lockedDrawingBlocks(edit.source, item, volume.cells);
        const writable = hits.filter(({ block }) => !locked(block));
        if (!writable.length) {
            return 'Unlock the drawing layer in Draw first.';
        }
        const ink = edit.action === 'Clear face' ? undefined : edit.ink;
        const sketch = paintFaces(item.sketch, volume.cells, { hits: writable, ink });
        return sketch === item.sketch ? item : { ...item, sketch };
    }
    if (edit.action === 'Paint') {
        const overrides = { ...item.sketch.overrides };
        let changed = false;
        for (const { block } of hits) {
            if (volume.cells[block] !== edit.ink) {
                overrides[block] = edit.ink;
                changed = true;
            }
        }
        return changed ? { ...item, sketch: { ...item.sketch, overrides } } : item;
    }
    const raise = edit.action === 'Raise';
    const stroke: BlockStroke = {
        hits,
        tool: raise ? 'Add' : 'Remove',
        shape: raise ? 'Raise' : 'Lower',
        size: 1,
        mirror: 'Off',
        strength: 1,
        ink: edit.ink
    };
    const columns = new Map(hits.map((hit) => [hit.block, raise ? 1 : -1]));
    const sketch = sculptSurface({ sketch: item.sketch, volume, visible, columns, stroke });
    if (typeof sketch === 'string') {
        return sketch;
    }
    if (sketch === item.sketch) {
        return item;
    }
    return sketch.depth === item.sketch.depth ? { ...item, sketch } : remapPull(item, sketch, stroke);
}
