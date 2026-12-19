import type { Drawing } from '../../layers/drawing-layers.ts';
import { lockedDrawingBlocks } from '../../layers/locked-drawing-blocks.ts';
import { wrapScarf } from '../../materials/wrap-scarf.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { adjacentCell, AREA, computeVolume, GRID_SIZE, type SceneHit } from '../extrusion.ts';
import { remapPull, sculptStroke, type BlockStroke } from './block-stroke.ts';
import { computeSilhouette } from './silhouette.ts';

export const gestures = [
    'Pull / push',
    'Inflate',
    'Smooth',
    'Pinch',
    'Recess',
    'Stretch',
    'Bend',
    'Join',
    'Scarf'
] as const;
export interface ShapeSettings {
    readonly gesture: typeof gestures[number];
    readonly scarfInk: number;
    readonly mirror: boolean;
    readonly protect: boolean;
}
export interface PatchEdit extends ShapeSettings {
    readonly hit: SceneHit;
    readonly amount: number;
}

export function computeShapePatch(item: WorldObject, source: Drawing | undefined, edit: PatchEdit) {
    const { amount, hit, gesture, mirror, protect } = edit;
    if (gesture === 'Scarf') {
        return wrapScarf(item, source, { block: hit.block, ink: edit.scarfInk, width: 1 + Math.max(0, amount) });
    }
    if (!amount) {
        return item;
    }
    if (gesture === 'Stretch' || gesture === 'Bend' || gesture === 'Join') {
        const start = hit.block % AREA;
        const end = start - amount * GRID_SIZE;
        return computeSilhouette(
            item,
            { tool: gesture, points: [start, end], size: gesture === 'Bend' ? 6 : 2 },
            source
        );
    }
    const { cells } = computeVolume(item.sketch);
    const locked = lockedDrawingBlocks(source, item, cells);
    const recess = gesture === 'Recess';
    const sides = [0, 1, 2, 3, 4, 5].filter((side) => Math.floor(side / 2) !== Math.floor(hit.face / 2));
    function fixed(block: number) {
        return !!locked?.(block) || (recess && sides.some((side) => !cells[adjacentCell(block, side)])) ||
            (protect && sides.some((side) => cells[adjacentCell(block, side)] !== cells[block]));
    }
    const stroke: BlockStroke = {
        shape: recess ? 'Carve' : gesture === 'Smooth'
            ? 'Smooth'
            : amount < 0
            ? 'Lower'
            : gesture === 'Inflate'
            ? 'Puff'
            : gesture === 'Pinch'
            ? 'Pinch'
            : 'Raise',
        tool: !recess && amount > 0 ? 'Add' : 'Remove',
        hits: [hit],
        strength: Math.abs(amount),
        size: recess && item.sketch.depth >= 9 ? 9 : gesture === 'Inflate' ? 7 : 5,
        mirror: mirror ? 'Width' : 'Off',
        ink: cells[hit.block],
        keepWall: recess,
        lockedLayer: fixed
    };
    const sketch = sculptStroke(item.sketch, stroke, item.parts);
    if (recess && sketch === item.sketch) {
        return 'Try a thicker spot or use Try shapes → Round.';
    }
    if (typeof sketch === 'string' || sketch === item.sketch) {
        return typeof sketch === 'string' ? sketch : item;
    }
    return remapPull(item, sketch, stroke);
}
