import type { Drawing } from '../../layers/drawing-layers.ts';
import { lockedDrawingBlocks } from '../../layers/locked-drawing-blocks.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import {
    adjacentCell,
    computeVolume,
    MAX_DEPTH
} from '../extrusion.ts';
import { protectedPartIssue } from '../revision/reconcile-parts.ts';
import {
    remapPull,
    sculptStroke,
    type BlockStroke
} from './block-stroke.ts';
import type { PatchEdit } from './shape-patch.ts';

export function sculptPatch(item: WorldObject, source: Drawing | undefined, edit: PatchEdit) {
    const { amount, hit, gesture, mirror, protect } = edit;
    const { cells, hidden } = computeVolume(item.sketch);
    const locked = lockedDrawingBlocks(source, item, cells);
    const recess = gesture === 'Recess';
    const sides = [0, 1, 2, 3, 4, 5].filter((side) => Math.floor(side / 2) !== Math.floor(hit.face / 2));
    function fixed(block: number) {
        return locked(block) || (recess && sides.some((side) => !cells[adjacentCell(block, side)])) ||
            (protect && sides.some((side) => cells[adjacentCell(block, side)] !== cells[block]));
    }
    const grow = amount > 0 && (gesture === 'Inflate' || gesture === 'Pull / push') && hit.face >= 4;
    const stroke: BlockStroke = {
        ...(grow ? { depthBudget: hidden ? 0 : MAX_DEPTH - item.sketch.depth } : {}),
        shape: resolveBrushShape(edit),
        tool: !recess && amount > 0 ? 'Add' : 'Remove',
        hits: [hit],
        strength: Math.abs(amount),
        size: edit.width ?? (recess && item.sketch.depth >= 9 ? 9 : gesture === 'Inflate' ? 7 : 5),
        mirror: mirror ? 'Width' : 'Off',
        ink: cells[hit.block],
        keepWall: recess || gesture === 'Square off',
        lockedLayer: fixed
    };
    const sketch = sculptStroke(item.sketch, stroke, item.parts);
    if (gesture === 'Square off' && sketch === item.sketch) {
        return 'Try an uneven spot or a wider brush to level it.';
    }
    if (recess && sketch === item.sketch) {
        return 'Pick a thicker spot so the recess leaves a back wall.';
    }
    if (typeof sketch === 'string' || sketch === item.sketch) {
        return typeof sketch === 'string' ? sketch : item;
    }
    const next = remapPull(item, sketch, stroke);
    return protectedPartIssue(item, next) || next;
}

function resolveBrushShape({ gesture, amount }: PatchEdit): BlockStroke['shape'] {
    if (gesture === 'Square off') {
        return 'Flatten';
    }
    if (gesture === 'Recess') {
        return 'Carve';
    }
    if (gesture === 'Smooth') {
        return 'Smooth';
    }
    if (amount < 0) {
        return 'Lower';
    }
    return gesture === 'Inflate' ? 'Puff' : gesture === 'Pinch' ? 'Pinch' : 'Raise';
}
