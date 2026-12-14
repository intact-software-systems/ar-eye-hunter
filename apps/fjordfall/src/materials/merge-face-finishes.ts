import { jsonEquals } from '@shared/repository/state-utils.ts';

import { computeVolume, type Sketch } from '../drawing/extrusion.ts';
import type { SurfaceFinish } from '../drawing/palette.ts';

// A shape change can move a face to a different address even if the old cell remains occupied.
function mayMoveFaces(before: Sketch, after: Sketch, edited: Sketch) {
    if (jsonEquals(before.faceFinishes, edited.faceFinishes) || jsonEquals(before, after)) {
        return false;
    }
    if (before.depth !== after.depth || !jsonEquals(before.grid, after.grid) || changesMultipleBlocks(before, after)) {
        return true;
    }
    const original = computeVolume(before).cells;
    const updated = computeVolume(after).cells;
    if (updated.some((ink, block) => Boolean(ink) !== Boolean(original[block]))) {
        return true;
    }

    const faces = new Set([...Object.keys(before.faceFinishes ?? {}), ...Object.keys(edited.faceFinishes ?? {})]);
    for (const key of faces) {
        const address = Number(key);
        if (jsonEquals(before.faceFinishes?.[address], edited.faceFinishes?.[address])) {
            continue;
        }
        const block = Math.floor(address / 6);
        if (original[block] !== updated[block] || before.faceInks?.[address] !== after.faceInks?.[address]) {
            return true;
        }
    }
    return false;
}

// Snapshots cannot distinguish a flip followed by repainting from an ordinary multi-block edit.
function changesMultipleBlocks(before: Sketch, after: Sketch) {
    const changedBlocks = new Set<number>();
    for (const layer of ['overrides', 'faceInks', 'faceFinishes'] as const) {
        const addresses = new Set([...Object.keys(before[layer] ?? {}), ...Object.keys(after[layer] ?? {})]);
        for (const key of addresses) {
            const address = Number(key);
            if (jsonEquals(before[layer]?.[address], after[layer]?.[address])) {
                continue;
            }
            changedBlocks.add(layer === 'overrides' ? address : Math.floor(address / 6));
            if (changedBlocks.size > 1) {
                return true;
            }
        }
    }
    return false;
}

export function mergeFaceFinishes(base: Sketch, current: Sketch, next: Sketch) {
    if (!base.faceFinishes && !current.faceFinishes && !next.faceFinishes) {
        return {};
    }
    if (jsonEquals(current, next)) {
        return current.faceFinishes ?? {};
    }
    if (mayMoveFaces(base, next, current) || mayMoveFaces(base, current, next)) {
        return;
    }

    const merged: Record<number, SurfaceFinish> = { ...current.faceFinishes };
    for (const key of new Set([...Object.keys(base.faceFinishes ?? {}), ...Object.keys(next.faceFinishes ?? {})])) {
        const address = Number(key);
        const original = base.faceFinishes?.[address];
        const incoming = next.faceFinishes?.[address];
        if (jsonEquals(original, incoming) || jsonEquals(merged[address], incoming)) {
            continue;
        }
        if (!jsonEquals(merged[address], original)) {
            return;
        }
        if (incoming) {
            merged[address] = incoming;
        }
        else {
            delete merged[address];
        }
    }
    return merged;
}
