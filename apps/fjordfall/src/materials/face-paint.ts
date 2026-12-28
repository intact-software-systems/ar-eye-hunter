import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { Sketch } from '../drawing/extrusion.ts';
import type { SurfaceFinish } from '../drawing/palette.ts';
import type { Drawing } from '../layers/drawing-layers.ts';
import type { FacePoint } from '../parts/selection-mask.ts';
import type { WorldObject } from '../world/fjord-world.ts';

export function toDrawing(sketch: Sketch): Drawing {
    const { faceInks, faceFinishes, ...drawing } = sketch;
    return drawing;
}

// The same block × 6 + side address is used for picking triangles in the scene.
export function withFacePaint(sketch: Sketch, faceInks: Record<number, number>): Sketch {
    const { faceInks: removed, ...plain } = sketch;
    return Object.keys(faceInks).length ? { ...plain, faceInks } : plain;
}

export function withFaceFinishes(sketch: Sketch, finishes: Record<number, SurfaceFinish>): Sketch {
    const { faceFinishes, ...plain } = sketch;
    return Object.keys(finishes).length ? { ...plain, faceFinishes: finishes } : plain;
}

export function moveFacePaint(sketch: Sketch, cells: Uint8Array, move: (block: number, face: number) => number) {
    if (!sketch.faceInks && !sketch.faceFinishes) {
        return sketch;
    }
    function remap<T>(values: Readonly<Record<number, T>> = {}) {
        const next: Record<number, T> = {};
        for (const [key, value] of Object.entries(values)) {
            const address = Number(key);
            const block = move(Math.floor(address / 6), address % 6);
            if (cells[block]) {
                next[block * 6 + address % 6] = value;
            }
        }
        return next;
    }
    return withFaceFinishes(withFacePaint(sketch, remap(sketch.faceInks)), remap(sketch.faceFinishes));
}
export function validFacePaint(sketch: Sketch, cells: Uint8Array) {
    return [sketch.faceInks, sketch.faceFinishes].every((values) =>
        !values || Object.keys(values).every((key) => cells[Math.floor(Number(key) / 6)])
    );
}
interface FaceComparison {
    readonly before: Sketch;
    readonly after: Sketch;
    readonly block: number;
    readonly moved?: number;
    readonly original?: WorldObject;
    readonly updated?: WorldObject;
}
export function sameFinish(before: WorldObject, after: WorldObject, ink: number) {
    return before.surfaceEffects?.[ink] === after.surfaceEffects?.[ink] &&
        jsonEquals(before.paintProperties?.[ink], after.paintProperties?.[ink]);
}
export function sameFaces({ before, after, block, moved = block, original, updated }: FaceComparison) {
    if (!before.faceInks && !after.faceInks && !before.faceFinishes && !after.faceFinishes) {
        return true;
    }
    for (let face = 0; face < 6; face++) {
        const ink = before.faceInks?.[block * 6 + face];
        if (
            !jsonEquals(before.faceFinishes?.[block * 6 + face], after.faceFinishes?.[moved * 6 + face]) ||
            ink !== after.faceInks?.[moved * 6 + face] ||
            (ink && original && updated && !sameFinish(original, updated, ink))
        ) {
            return false;
        }
    }
    return true;
}

interface FacePaint {
    readonly hits: readonly FacePoint[];
    readonly ink: number | undefined;
}

export function paintFaces(sketch: Sketch, cells: Uint8Array, { hits, ink }: FacePaint) {
    const paints = { ...sketch.faceInks };
    let changed = false;
    for (const { block, face } of hits) {
        const key = block * 6 + face;
        const colour = ink === cells[block] ? undefined : ink;
        if (paints[key] === colour) {
            continue;
        }
        if (colour === undefined) {
            delete paints[key];
        }
        else {
            paints[key] = colour;
        }
        changed = true;
    }
    return changed ? withFacePaint(sketch, paints) : sketch;
}
