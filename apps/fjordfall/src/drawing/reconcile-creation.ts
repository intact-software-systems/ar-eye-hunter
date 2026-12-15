import type { Drawing } from '../layers/drawing-layers.ts';
import { moveFacePaint, sameFaces, sameFinish } from '../materials/face-paint.ts';
import type { ObjectPart } from '../parts/part-selection.ts';
import { orderedRules, withRules } from '../rules/linked-rules.ts';
import { SELF } from '../rules/object-rule.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { computeVolume } from './extrusion.ts';
import { reshapeSketch } from './reshape-sketch.ts';

export interface CreationRevision {
    readonly kind: 'Redraw' | 'Depth' | 'Blocks';
    readonly before: WorldObject;
    readonly after: WorldObject;
    readonly details: readonly string[];
    readonly blocked: string;
    readonly destructive: boolean;
}

export function protectedPartIssue(before: WorldObject, after: WorldObject) {
    const protectedParts = before.parts?.filter((part) => part.locked || part.hidden);
    if (!protectedParts?.length) {
        return '';
    }
    const previous = computeVolume(before.sketch);
    const next = computeVolume(after.sketch);
    for (const part of protectedParts) {
        const moved = after.parts?.find((candidate) => candidate.id === part.id);
        if (
            !moved || moved.blocks.length !== part.blocks.length ||
            part.blocks.some((block, index) => {
                const ink = previous.cells[block];
                return !sameFaces({
                    original: before,
                    updated: after,
                    before: before.sketch,
                    after: after.sketch,
                    block,
                    moved: moved.blocks[index]
                }) ||
                    ink !== next.cells[moved.blocks[index]] ||
                    !sameFinish(before, after, ink);
            })
        ) {
            return 'Unlock or show ' + part.name + ' before changing these blocks.';
        }
    }
    return '';
}

function reconcileParts(before: WorldObject, cells: Uint8Array, move: (block: number) => number) {
    const details: string[] = [];
    let blocked = '';
    const parts: ObjectPart[] = [];
    const used = new Set<number>();
    for (const part of before.parts ?? []) {
        const blocks: number[] = [];
        for (const original of part.blocks) {
            const block = move(original);
            if (cells[block] && !used.has(block)) {
                used.add(block);
                blocks.push(block);
            }
        }
        const removed = part.blocks.length - blocks.length;
        const pivot = move(part.pivot);
        if (pivot < 0 && (part.locked || part.hidden)) {
            blocked = 'Unlock or show ' + part.name + ' before changing its pivot.';
        }
        if (part.whole) {
            parts.push({ ...part, pivot: pivot < 0 ? Math.max(0, cells.findIndex(Boolean)) : pivot });
            continue;
        }
        if (!blocks.length) {
            details.push(part.name + (part.clip ? ' and its animation will be removed.' : ' will be removed.'));
            continue;
        }
        const resetPivot = pivot < 0 || (part.blocks.includes(part.pivot) && !blocks.includes(pivot));
        if (removed) {
            details.push(part.name + ' loses ' + removed + (removed === 1 ? ' block.' : ' blocks.'));
        }
        if (resetPivot) {
            details.push(part.name + ' needs a new pivot. The first remaining block will be used.');
        }
        parts.push({ ...part, blocks, pivot: resetPivot ? blocks[0] : pivot });
    }
    return { parts, blocked, details };
}

function reconcileRules(before: WorldObject, parts: readonly ObjectPart[], details: string[]) {
    let removedActions = 0;
    const entries = orderedRules(before);
    const rules = entries.flatMap(({ rule, missing }) => {
        const unresolved: number[] = [];
        const actions = [];
        for (const [index, action] of rule.actions.entries()) {
            if (missing.includes(index)) {
                unresolved.push(actions.length);
            }
            else if (
                (action.kind === 'Start animation' || action.kind === 'Stop animation') &&
                (action.target === SELF || action.target === before.id) &&
                !parts.some((part) => part.id === action.name && part.clip)
            ) {
                continue;
            }
            actions.push(action);
        }
        while (actions.at(-1)?.kind === 'Wait') {
            actions.pop();
        }
        if (!actions.length) {
            return [];
        }
        removedActions += rule.actions.length - actions.length;
        return [{ rule: { ...rule, actions }, missing: unresolved }];
    });
    if (removedActions) {
        details.push(
            removedActions + (removedActions === 1 ? ' rule action will be removed.' : ' rule actions will be removed.')
        );
    }
    const removedRules = entries.length - rules.length;
    if (removedRules) {
        details.push(
            removedRules +
                (removedRules === 1 ? ' animation rule will be removed.' : ' animation rules will be removed.')
        );
    }
    return rules;
}

export function remapPresetFin(before: WorldObject, after: WorldObject) {
    if (
        !before.swimDesign?.fin || before.sketch.depth === after.sketch.depth || before.swimDesign !== after.swimDesign
    ) {
        return after;
    }
    const { move } = reshapeSketch(before.sketch, after.sketch.depth);
    return { ...after, ...remapFin(before, computeFaceMove(before.sketch.depth, move)) };
}

function remapFin(before: WorldObject, moveFace: (block: number, face: number) => number) {
    const { swimDesign } = before;
    if (!swimDesign?.fin) {
        return {};
    }
    const { fin } = swimDesign;
    const face = fin.face % 6;
    const block = moveFace(Math.floor(fin.face / 6), face);
    return { swimDesign: { ...swimDesign, fin: { ...fin, face: block * 6 + face } } };
}

function computeFaceMove(depth: number, move: (block: number) => number) {
    return (block: number, face: number) => depth === 1 && face === 4 ? block : move(block);
}

export function reconcileCreation(before: WorldObject, change: number | Drawing, source?: Drawing): CreationRevision {
    const { sketch: reshaped, move, lost } = reshapeSketch(before.sketch, change, source);
    const volume = computeVolume(reshaped);
    const moveFace = computeFaceMove(before.sketch.depth, move);
    const sketch = before.sketch.faceInks || before.sketch.faceFinishes
        ? moveFacePaint(
            { ...before.sketch, ...reshaped },
            volume.cells,
            moveFace
        )
        : reshaped;
    const { parts, blocked: pivotIssue, details } = reconcileParts(before, volume.cells, move);
    details.push(...describeLostEdits(before.sketch, sketch, lost));
    const { camera, parts: originalParts, ...rest } = before;
    const mount = camera && { ...camera, block: move(camera.block) };
    const keepCamera = mount && volume.cells[mount.block];
    if (mount && !keepCamera) {
        details.push('The camera mount will be removed.');
    }
    const after = withRules({
        ...rest,
        sketch,
        ...remapFin(before, moveFace),
        ...(parts.length ? { parts } : {}),
        ...(keepCamera ? { camera: mount } : {})
    }, reconcileRules(before, parts, details));
    const blocked = pivotIssue || protectedPartIssue(before, after) || (volume.count ? '' : 'Keep at least one block.');
    const layered = typeof change !== 'number' && !!(change.layers || source?.layers);
    return describeRevision({
        before,
        after,
        blocked,
        details,
        layered,
        kind: typeof change === 'number' ? 'Depth' : 'Redraw'
    });
}

function describeLostEdits(original: Drawing, sketch: Drawing, lost: number) {
    const details: string[] = [];
    const lostFaces = Object.keys(original.faceInks ?? {}).length - Object.keys(sketch.faceInks ?? {}).length;
    const lostFinishes = Object.keys(original.faceFinishes ?? {}).length -
        Object.keys(sketch.faceFinishes ?? {}).length;
    if (lostFinishes > 0) {
        details.push(
            lostFinishes + (lostFinishes === 1 ? ' face finish will be lost.' : ' face finishes will be lost.')
        );
    }
    if (lostFaces > 0) {
        details.push(lostFaces + (lostFaces === 1 ? ' painted face will be lost.' : ' painted faces will be lost.'));
    }
    if (lost) {
        details.push(lost + (lost === 1 ? ' block edit will be lost.' : ' block edits will be lost.'));
    }
    return details;
}

interface RevisionDescription {
    readonly before: WorldObject;
    readonly after: WorldObject;
    readonly blocked: string;
    readonly details: string[];
    readonly layered: boolean;
    readonly kind: 'Depth' | 'Redraw';
}

function describeRevision({ before, after, blocked, details, layered, kind }: RevisionDescription): CreationRevision {
    const { sketch } = after;
    if (layered && before.sketch.depth !== sketch.depth) {
        details.push('Depth changes from ' + before.sketch.depth + ' to ' + sketch.depth + ' blocks.');
    }
    const destructive = details.length > 0;
    if (kind === 'Redraw') {
        const changed = sketch.grid.filter((ink, index) => ink !== before.sketch.grid[index]).length;
        details.unshift(
            layered
                ? 'Rebuild the drawing at ' + sketch.depth + ' blocks deep.'
                : changed + ' drawing pixels changed. The depth stays at ' + sketch.depth + '.'
        );
    }
    else {
        details.unshift('Depth changes from ' + before.sketch.depth + ' to ' + sketch.depth + ' blocks.');
    }
    return { kind, before, after, details, blocked, destructive };
}
