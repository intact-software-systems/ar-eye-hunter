import { colours } from '../../drawing/palette.ts';
import { composeDrawing, type Drawing } from '../../layers/drawing-layers.ts';
import { withFacePaint } from '../face-paint.ts';
import type { Target } from './pattern-target.ts';

export interface PixelPattern {
    readonly tile: readonly number[];
    readonly turns: number;
    readonly scale: number;
    readonly channel: 'Both' | 'Surface' | 'Colour';
}
export interface PatternSelection {
    readonly scope: 'All' | 'Region' | 'One';
    readonly point: number;
}

export function connected({ inks, width }: Pick<Target, 'inks' | 'width'>, start: number) {
    const seen = new Set([start]);
    for (const point of seen) {
        const neighbours = [point - width, point + width];
        if (point % width) {
            neighbours.push(point - 1);
        }
        if (point % width < width - 1) {
            neighbours.push(point + 1);
        }
        for (const neighbour of neighbours) {
            if (inks[neighbour] === inks[start]) {
                seen.add(neighbour);
            }
        }
    }
    return seen;
}
function patternedInk(pattern: PixelPattern, original: number, offset: { column: number; row: number; }) {
    let x = (Math.floor(offset.column / pattern.scale) % 4 + 4) % 4;
    let y = (Math.floor(offset.row / pattern.scale) % 4 + 4) % 4;
    for (let turn = 0; turn < pattern.turns; turn++) {
        [x, y] = [y, 3 - x];
    }
    const ink = pattern.tile[y * 4 + x];
    if (!ink) {
        return original;
    }
    const count = colours.length;
    if (pattern.channel === 'Surface') {
        return ink - (ink - 1) % count + (original - 1) % count;
    }
    if (pattern.channel === 'Colour') {
        return original - (original - 1) % count + (ink - 1) % count;
    }
    return ink;
}
function applyInks(target: Target, inks: number[]): Drawing {
    const { drawing, blocks } = target;
    if (blocks && target.face !== undefined && target.base) {
        const paints = { ...drawing.faceInks };
        for (const [i, ink] of inks.entries()) {
            if (ink === target.inks[i]) {
                continue;
            }
            const key = blocks[i] * 6 + target.face;
            if (ink === target.base[blocks[i]]) {
                delete paints[key];
            }
            else {
                paints[key] = ink;
            }
        }
        return withFacePaint(drawing, paints);
    }
    if (blocks) {
        const overrides = { ...drawing.overrides };
        inks.forEach((ink, i) => {
            if (ink !== target.inks[i]) {
                overrides[blocks[i]] = ink;
            }
        });
        return { ...drawing, overrides };
    }
    if (!drawing.layers) {
        return { ...drawing, grid: inks };
    }
    return composeDrawing(drawing.layers.map((l) => l.id === target.layer ? { ...l, grid: inks } : l));
}
export function previewPattern(target: Target, pattern: PixelPattern, { scope, point }: PatternSelection) {
    const { drawing, inks, width } = target;
    const reject = (error: string) => ({ result: drawing, changed: 0, error, inks });
    if (target.error) {
        return reject(target.error);
    }
    if (scope !== 'All' && !inks[point]) {
        return reject('Pick a painted spot in the preview.');
    }
    const region = scope === 'Region' ? connected(target, point) : undefined;
    let changed = 0;
    const origin = scope === 'All' ? 0 : point;
    const next = inks.map((original, i) => {
        if (!original || (scope === 'One' && point !== i) || (region && !region.has(i))) {
            return original;
        }
        const ink = patternedInk(pattern, original, {
            column: i % width - origin % width,
            row: Math.floor(i / width) - Math.floor(origin / width)
        });
        if (ink !== original) {
            changed++;
        }
        return ink;
    });
    if (!changed) {
        return reject(inks.some(Boolean) ? 'No change. Try another colour or pattern.' : 'Draw something first.');
    }
    return { result: applyInks(target, next), changed, error: '', inks: next };
}
