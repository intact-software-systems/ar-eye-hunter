import {
    remapPull,
    visibleSurface,
    type BlockStroke
} from '../drawing/block-stroke.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE,
    resolveFaceInk,
    type Volume
} from '../drawing/extrusion.ts';
import { sculptSurface } from '../drawing/sculpt-surface.ts';
import { computeStroke } from '../drawing/stroke.ts';
import { withFacePaint } from '../materials/face-paint.ts';
import type { WorldObject } from '../world/fjord-world.ts';

export const horizontalSides = ['Front', 'Right', 'Back', 'Left'] as const;
export const sides = ['Front', 'Right', 'Top', 'Back', 'Left', 'Bottom'] as const;
export interface BlockProjection {
    readonly face: number;
    readonly inks: readonly number[];
    readonly width: number;
    readonly height: number;
    readonly blocks: readonly number[];
    readonly visible: Volume;
    readonly volume: Volume;
}
export interface ProjectionEdit {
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

export function projectBlocks(item: WorldObject) {
    const volume = computeVolume(item.sketch);
    const visible = visibleSurface(volume, item.parts ?? []);
    const { minX, maxX, minRow, maxRow, minZ, maxZ } = volume;
    const horizontal = [
        { face: 5, width: maxX - minX + 1, at: (block: number) => block % GRID_SIZE - minX },
        { face: 1, width: maxZ - minZ + 1, at: (block: number) => maxZ - Math.floor(block / AREA) },
        { face: 4, width: maxX - minX + 1, at: (block: number) => maxX - block % GRID_SIZE },
        { face: 0, width: maxZ - minZ + 1, at: (block: number) => Math.floor(block / AREA) - minZ }
    ];
    function project(side: typeof sides[number]): BlockProjection {
        const vertical = side === 'Top' || side === 'Bottom';
        const turn = vertical ? 0 : horizontalSides.indexOf(side);
        const across = horizontal[computeHorizontalIndex(item.forward, turn)];
        const down = horizontal[computeHorizontalIndex(item.forward, side === 'Top' ? 3 : 1)];
        const width = across.width;
        const height = vertical ? down.width : maxRow - minRow + 1;
        const face = side === 'Top' ? 2 : side === 'Bottom' ? 3 : across.face;
        const blocks = Array<number>(width * height).fill(-1);
        // Block indices increase along every axis. Negative faces keep the first hit and positive faces take the last.
        for (let i = 0; i < visible.cells.length; i++) {
            if (!visible.cells[i]) {
                continue;
            }
            const row = vertical ? down.at(i) : Math.floor(i % AREA / GRID_SIZE) - minRow;
            const index = row * width + across.at(i);
            if (blocks[index] < 0 || face % 2) {
                blocks[index] = i;
            }
        }
        const inks = blocks.map((block) => block < 0 ? 0 : resolveFaceInk(visible, block, face));
        return { width, height, face, blocks, visible, volume, inks };
    }
    return {
        Front: project('Front'),
        Right: project('Right'),
        Back: project('Back'),
        Left: project('Left'),
        Top: project('Top'),
        Bottom: project('Bottom')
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
    if (edit.action === 'Face' || edit.action === 'Clear face') {
        return paintFaces(item, view, edit);
    }
    const hits = computeProjectionHits(view, edit);
    if (!hits.length) {
        return item;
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

function paintFaces(item: WorldObject, view: BlockProjection, edit: ProjectionEdit) {
    const hits = computeProjectionHits(view, edit);
    const paints = { ...item.sketch.faceInks };
    let changed = false;
    for (const { block, face } of hits) {
        const key = block * 6 + face;
        if (edit.action === 'Clear face' || edit.ink === view.volume.cells[block]) {
            if (!paints[key]) {
                continue;
            }
            delete paints[key];
        }
        else {
            if (paints[key] === edit.ink) {
                continue;
            }
            paints[key] = edit.ink;
        }
        changed = true;
    }
    return changed ? { ...item, sketch: withFacePaint(item.sketch, paints) } : item;
}
