import type { Drawing } from '../../layers/drawing-layers.ts';
import { lockedDrawingBlocks } from '../../layers/locked-drawing-blocks.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { adjacentCell, computeVolume } from '../extrusion.ts';
import {
    remapPull,
    sculptStroke,
    type BlockStroke
} from './block-stroke.ts';
import type { PatchEdit } from './shape-patch.ts';

export function sculptPatch(item: WorldObject, source: Drawing | undefined, edit: PatchEdit) {
    const { amount, hit, gesture, mirror, protect } = edit;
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
        size: edit.width ?? (recess && item.sketch.depth >= 9 ? 9 : gesture === 'Inflate' ? 7 : 5),
        mirror: mirror ? 'Width' : 'Off',
        ink: cells[hit.block],
        keepWall: recess,
        lockedLayer: fixed
    };
    const sketch = sculptStroke(item.sketch, stroke, item.parts);
    if (recess && sketch === item.sketch) {
        return 'Pick a thicker spot so the recess leaves a back wall.';
    }
    if (typeof sketch === 'string' || sketch === item.sketch) {
        return typeof sketch === 'string' ? sketch : item;
    }
    return remapPull(item, sketch, stroke);
}
