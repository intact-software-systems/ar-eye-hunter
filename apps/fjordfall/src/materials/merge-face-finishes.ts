import { jsonEquals } from '@shared/repository/state-utils.ts';

import { computeVolume, type Sketch } from '../drawing/extrusion.ts';
import type { SurfaceFinish } from '../drawing/palette.ts';

// A shape change can move a face to a different address even if the old cell remains occupied.
function changedShape(before: Sketch, after: Sketch) {
    if (before.depth !== after.depth) {
        return true;
    }
    const original = computeVolume(before).cells;
    return computeVolume(after).cells.some((ink, block) => Boolean(ink) !== Boolean(original[block]));
}

export function mergeFaceFinishes(base: Sketch, current: Sketch, next: Sketch) {
    if (!base.faceFinishes && !current.faceFinishes && !next.faceFinishes) {
        return {};
    }
    if (jsonEquals(current, next)) {
        return current.faceFinishes ?? {};
    }
    if (
        (!jsonEquals(base.faceFinishes, current.faceFinishes) && changedShape(base, next)) ||
        (!jsonEquals(base.faceFinishes, next.faceFinishes) && changedShape(base, current))
    ) {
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
