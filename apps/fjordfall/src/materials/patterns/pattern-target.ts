import { GRID_SIZE } from '../../drawing/extrusion.ts';
import type { Drawing } from '../../layers/drawing-layers.ts';
import { projectBlocks, type sides } from '../../layers/projection/block-projections.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export interface Target {
    readonly drawing: Drawing;
    readonly width: number;
    readonly height: number;
    readonly inks: readonly number[];
    readonly face?: number;
    readonly base?: Uint8Array;
    readonly blocks?: readonly number[];
    readonly error: string;
    readonly layer?: string;
}
export function drawingTarget(drawing: Drawing, id: string): Target {
    const layer = drawing.layers?.find((l) => l.id === id);
    const protectedLayer = drawing.layers && (!layer?.visible || layer.locked);
    return {
        drawing,
        width: GRID_SIZE,
        height: GRID_SIZE,
        inks: layer?.grid ?? drawing.grid,
        layer: id,
        error: protectedLayer ? 'Select a visible, unlocked layer.' : ''
    };
}
export function modelTarget(item: WorldObject, side: typeof sides[number], facesOnly = false): Target {
    const { width, height, blocks, visible, face, inks: painted } = projectBlocks(item)[side];
    const inks = facesOnly ? painted : blocks.map((block) => block < 0 ? 0 : visible.cells[block]);
    return {
        drawing: item.sketch,
        width,
        height,
        inks,
        blocks,
        ...(facesOnly ? { face, base: visible.cells } : {}),
        error: ''
    };
}
