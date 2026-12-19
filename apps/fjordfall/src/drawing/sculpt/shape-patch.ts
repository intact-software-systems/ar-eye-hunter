import type { Drawing } from '../../layers/drawing-layers.ts';
import { lockedDrawingBlocks } from '../../layers/locked-drawing-blocks.ts';
import { wrapScarf } from '../../materials/wrap-scarf.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { adjacentCell, AREA, computeVolume, GRID_SIZE, type SceneHit } from '../extrusion.ts';
import { protectedPartIssue } from '../revision/reconcile-parts.ts';
import { remapPull, sculptStroke, type BlockStroke } from './block-stroke.ts';
import { movePatch } from './move-patch.ts';
import { reflect } from './reflected-blocks.ts';
import { computeSilhouette } from './silhouette.ts';

export const gestures = [
    'Pull / push',
    'Inflate',
    'Smooth',
    'Pinch',
    'Recess',
    'Move',
    'Stretch',
    'Bend',
    'Squash',
    'Curl',
    'Join',
    'Soft join',
    'Scarf'
] as const;
export interface ShapeSettings {
    readonly width?: number;
    readonly gesture: typeof gestures[number];
    readonly scarfInk: number;
    readonly mirror: boolean;
    readonly protect: boolean;
}
export interface PatchEdit extends ShapeSettings {
    readonly hit: SceneHit;
    readonly amount: number;
    readonly sideways?: number;
}

// Quick edits cannot move the centre of a working joint or drop its animation.
export function playingShapeIssue(before: WorldObject, after: WorldObject) {
    for (const part of before.parts ?? []) {
        const next = after.parts?.find((candidate) => candidate.id === part.id);
        if (
            !next || next.clip !== part.clip || next.ability !== part.ability ||
            (part.clip || part.ability !== 'Manual') && next.pivot !== part.pivot
        ) {
            return 'Keep the pivot of ' + part.name + ' in place or use Edit creation.';
        }
    }
    return protectedPartIssue(before, after);
}

export function directionalGesture(gesture: ShapeSettings['gesture']) {
    return gesture === 'Move' || gesture === 'Bend' || gesture === 'Stretch' || gesture === 'Squash' ||
        gesture === 'Curl' || gesture === 'Join' || gesture === 'Soft join';
}

export function computeShapePatch(item: WorldObject, source: Drawing | undefined, edit: PatchEdit) {
    const { amount, hit, gesture, mirror } = edit;
    if (gesture === 'Scarf') {
        return wrapScarf(item, source, { block: hit.block, ink: edit.scarfInk, width: 1 + Math.max(0, amount) });
    }
    const sideways = directionalGesture(gesture) ? edit.sideways ?? 0 : 0;
    if (!amount && !sideways) {
        return item;
    }
    if (gesture === 'Move') {
        return movePatch(item, source, edit);
    }
    if (
        gesture === 'Stretch' || gesture === 'Bend' || gesture === 'Squash' || gesture === 'Curl' ||
        gesture === 'Join' || gesture === 'Soft join'
    ) {
        const start = hit.block % AREA;
        const x = start % GRID_SIZE + sideways;
        if (x < 0 || x >= GRID_SIZE) {
            return 'Stay inside the drawing grid.';
        }
        const end = start - amount * GRID_SIZE + sideways;
        if (gesture === 'Soft join') {
            return computeSilhouette(item, { tool: 'Join', points: [start, end], size: 5, flare: true }, source);
        }
        const size = gesture === 'Bend' ? 6 : gesture === 'Curl' ? 9 : 2;
        const shaped = computeSilhouette(
            item,
            { tool: gesture, points: [start, end], size },
            source
        );
        if (!mirror || gesture === 'Join' || typeof shaped === 'string') {
            return shaped;
        }
        const volume = computeVolume(item.sketch);
        const partner = reflect(start, 'Width', volume);
        const to = reflect(end, 'Width', volume);
        if (to < 0 || partner < 0) {
            return 'Keep both tips inside the grid.';
        }
        if ((start - partner) * (end - to) <= 0) {
            return 'Keep each tip on its side or uncheck Mirror pair.';
        }
        return computeSilhouette(
            shaped,
            { tool: gesture, points: [partner, to], size },
            source
        );
    }
    return sculptPatch(item, source, edit);
}

function sculptPatch(item: WorldObject, source: Drawing | undefined, edit: PatchEdit) {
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
        return 'Try a thicker spot or use Try shapes → Round.';
    }
    if (typeof sketch === 'string' || sketch === item.sketch) {
        return typeof sketch === 'string' ? sketch : item;
    }
    return remapPull(item, sketch, stroke);
}
