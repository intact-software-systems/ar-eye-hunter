import { sameFaces, sameFinish } from '../../materials/face-paint.ts';
import type { ObjectPart } from '../../parts/part-selection.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { computeVolume } from '../extrusion.ts';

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

export function reconcileParts(before: WorldObject, cells: Uint8Array, move: (block: number) => number) {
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
