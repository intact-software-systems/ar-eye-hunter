import type { ObjectPart } from '../parts/part-selection.ts';
import { orderedRules, withRules } from '../rules/linked-rules.ts';
import { SELF } from '../rules/object-rule.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import {
    AREA,
    computeVolume,
    type Sketch
} from './extrusion.ts';

export interface CreationRevision {
    readonly kind: 'Redraw' | 'Depth';
    readonly before: WorldObject;
    readonly after: WorldObject;
    readonly details: readonly string[];
    readonly blocked: string;
    readonly destructive: boolean;
}

// Keep both ends fixed. An odd spare slice belongs to the illustrated (+Z) face.
function movedBlock(block: number, from: number, to: number) {
    const layer = Math.floor(block / AREA);
    const kept = Math.min(from, to);
    if (layer >= from || layer < Math.floor(kept / 2) || (to === 1 && layer === 0)) {
        return block;
    }
    if (layer >= from - Math.ceil(kept / 2)) {
        return block + (to - from) * AREA;
    }
    return -1;
}

function reshape(before: Sketch, change: number | Sketch) {
    const depth = typeof change === 'number' ? change : before.depth;
    const grid = typeof change === 'number' ? before.grid : change.grid;
    const overrides: Record<number, number> = {};
    const move = (block: number) => movedBlock(block, before.depth, depth);
    let lost = 0;
    for (const [key, ink] of Object.entries(before.overrides)) {
        const index = Number(key);
        const column = index % AREA;
        const target = move(index);
        if (target < 0 || (before.grid[column] && !grid[column])) {
            lost++;
            continue;
        }
        if (depth === 1 && before.depth > 1 && target < AREA && !ink) {
            const opposite = index === column ? (before.depth - 1) * AREA + column : column;
            if (before.overrides[opposite] ?? before.grid[column]) {
                lost++;
                continue;
            }
        }
        if (target in overrides && overrides[target] !== ink) {
            lost++;
            // Hidden edits from older saves cannot displace the visible face on expansion.
            if (index >= before.depth * AREA) {
                continue;
            }
        }
        overrides[target] = ink;
        if (before.depth === 1 && depth > 1 && index < AREA) {
            overrides[index] = ink;
        }
    }
    const sketch = { ...before, depth, grid, overrides };
    return { sketch, move, lost };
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
            part.blocks.some((block, index) => previous.cells[block] !== next.cells[moved.blocks[index]])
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

export function reconcileCreation(before: WorldObject, change: number | Sketch): CreationRevision {
    const { sketch, move, lost } = reshape(before.sketch, change);
    const volume = computeVolume(sketch);
    const { parts, blocked: pivotIssue, details } = reconcileParts(before, volume.cells, move);
    if (lost) {
        details.push(lost + (lost === 1 ? ' block edit will be lost.' : ' block edits will be lost.'));
    }
    const { camera, parts: originalParts, ...rest } = before;
    const mount = camera && { ...camera, block: move(camera.block) };
    const keepCamera = mount && volume.cells[mount.block];
    if (mount && !keepCamera) {
        details.push('The camera mount will be removed.');
    }
    const rules = reconcileRules(before, parts, details);
    const destructive = details.length > 0;
    const redraw = typeof change !== 'number';
    if (redraw) {
        const changed = sketch.grid.filter((ink, index) => ink !== before.sketch.grid[index]).length;
        details.unshift(changed + ' drawing pixels changed. The depth stays at ' + sketch.depth + '.');
    }
    else {
        details.unshift('Depth changes from ' + before.sketch.depth + ' to ' + sketch.depth + ' blocks.');
    }
    const after = withRules({
        ...rest,
        sketch,
        ...(parts.length ? { parts } : {}),
        ...(keepCamera ? { camera: mount } : {})
    }, rules);
    const blocked = pivotIssue || protectedPartIssue(before, after) || (volume.count ? '' : 'Keep at least one block.');
    return { kind: redraw ? 'Redraw' : 'Depth', before, after, details, blocked, destructive };
}
