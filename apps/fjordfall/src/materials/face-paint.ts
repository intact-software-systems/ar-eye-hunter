import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { Sketch } from '../drawing/extrusion.ts';
import type { WorldObject } from '../world/fjord-world.ts';

// The same block × 6 + side address is used for picking triangles in the scene.
export function withFacePaint(sketch: Sketch, faceInks: Record<number, number>): Sketch {
    const { faceInks: removed, ...plain } = sketch;
    return Object.keys(faceInks).length ? { ...plain, faceInks } : plain;
}

export function moveFacePaint(sketch: Sketch, cells: Uint8Array, move: (block: number, face: number) => number) {
    if (!sketch.faceInks) {
        return sketch;
    }
    const next: Record<number, number> = {};
    for (const [key, ink] of Object.entries(sketch.faceInks)) {
        const address = Number(key);
        const block = move(Math.floor(address / 6), address % 6);
        if (cells[block]) {
            next[block * 6 + address % 6] = ink;
        }
    }
    return withFacePaint(sketch, next);
}
export function validFacePaint(sketch: Sketch, cells: Uint8Array) {
    return !sketch.faceInks || Object.keys(sketch.faceInks).every((key) => cells[Math.floor(Number(key) / 6)]);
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
    if (!before.faceInks && !after.faceInks) {
        return true;
    }
    for (let face = 0; face < 6; face++) {
        const ink = before.faceInks?.[block * 6 + face];
        if (
            ink !== after.faceInks?.[moved * 6 + face] ||
            (ink && original && updated && !sameFinish(original, updated, ink))
        ) {
            return false;
        }
    }
    return true;
}
