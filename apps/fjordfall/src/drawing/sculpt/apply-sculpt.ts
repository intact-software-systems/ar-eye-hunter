import { moveFacePaint } from '../../materials/face-paint.ts';
import { AREA, computeVolume, MAX_DEPTH, type Sketch, type Volume } from '../extrusion.ts';

interface SculptResult {
    readonly sketch: Sketch;
    readonly volume: Volume;
    readonly edits: ReadonlyMap<number, number>;
    readonly symmetric: boolean;
    readonly before: number;
    readonly after: number;
}

export function applySculpt(input: SculptResult): Sketch | string {
    return input.edits.size ? reshape(input) : input.sketch;
}

export function padBack(sketch: Sketch, volume: Volume, before: number) {
    return reshape({ sketch, volume, before, after: 0, symmetric: false, edits: new Map() });
}

function reshape({ sketch, volume, edits, symmetric, before, after }: SculptResult): Sketch | string {
    if (symmetric) {
        before = after = Math.max(before, after);
    }
    const depth = sketch.depth + before + after;
    if (depth > MAX_DEPTH || (depth > sketch.depth && volume.hidden)) {
        return 'No room to grow. Check the depth and hidden edits.';
    }
    const overrides: Record<number, number> = {};
    for (const [key, ink] of Object.entries(sketch.overrides)) {
        overrides[Number(key) + before * AREA] = ink;
    }
    for (let z = 0; z < depth; z++) {
        if (z >= before && z < before + sketch.depth) {
            continue;
        }
        sketch.grid.forEach((ink, i) => {
            if (ink) {
                overrides[z * AREA + i] = 0;
            }
        });
    }
    for (const [cell, value] of edits) {
        overrides[cell + before * AREA] = value;
    }
    const next = { ...sketch, depth, overrides };
    const result = computeVolume(next);
    return result.count
        ? moveFacePaint(next, result.cells, (block) => block + before * AREA)
        : 'Keep at least one block.';
}
