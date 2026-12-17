import { GRID_SIZE } from '../../drawing/extrusion.ts';
import { pigmentRegions, type Region } from './pigment-regions.ts';

function mirroredOverlap(a: Region, b: Region) {
    const right = new Set(b.pixels);
    const axisSum = Math.round((a.left + a.right + b.left + b.right) / 2);
    const rowShift = Math.round((b.top + b.bottom - a.top - a.bottom) / 2);
    let shared = 0;
    for (const point of a.pixels) {
        const x = axisSum - point % GRID_SIZE;
        const y = Math.floor(point / GRID_SIZE) + rowShift;
        if (x >= b.left && x <= b.right && right.has(y * GRID_SIZE + x)) {
            shared++;
        }
    }
    return 2 * shared / (a.pixels.length + b.pixels.length);
}

function similarity(a: Region, b: Region) {
    const ratio = (x: number, y: number) => Math.min(x, y) / Math.max(x, y);
    const shape = Math.min(ratio(a.width, b.width), ratio(a.height, b.height), ratio(a.pixels.length, b.pixels.length));
    const vertical = Math.abs(a.top + a.bottom - b.top - b.bottom) / 2;
    if (shape < .5 || vertical >= Math.min(a.height, b.height) * .5) {
        return 0;
    }
    const overlap = mirroredOverlap(a, b);
    return overlap < .65 ? 0 : overlap * shape * Math.sqrt(a.pixels.length + b.pixels.length) / (1 + vertical * .1);
}

type Band = 'top' | 'bottom' | 'whole';

interface Match {
    readonly left: readonly number[];
    readonly right: readonly number[];
    readonly label: string;
    readonly score: number;
}

export function matchRegions(grid: Uint8Array) {
    const { body, all, top, bottom } = pigmentRegions(grid);
    const matches: Match[] = [];
    const middle = (body.left + body.right) / 2;
    function locationLabel(a: Region, b: Region, band: Band) {
        const margin = Math.max(1, body.height * .1);
        if (band === 'top' && Math.max(a.top, b.top) <= body.top + margin) {
            return 'ear';
        }
        if (band === 'bottom' && Math.min(a.bottom, b.bottom) >= body.bottom - margin) {
            return 'wheel';
        }
        if (a.left === body.left && b.right === body.right && Math.min(a.height, b.height) >= body.height * .4) {
            const row = Math.round((a.top + a.bottom + b.top + b.bottom) / 4);
            if (grid[row * GRID_SIZE + Math.floor(middle)]) {
                return 'wing';
            }
        }
        return 'part';
    }
    function compare(candidates: Region[], band: Band) {
        const left = candidates.filter((region) => region.right < middle);
        const right = candidates.filter((region) => region.left > middle);
        for (const a of left) {
            for (const b of right) {
                if (grid[a.pixels[0]] !== grid[b.pixels[0]]) {
                    continue;
                }
                const balance = Math.abs((a.left + b.right) / 2 - middle) / body.width;
                if (balance > .1) {
                    continue;
                }
                const score = similarity(a, b);
                if (!score) {
                    continue;
                }
                const label = locationLabel(a, b, band);
                matches.push({
                    left: a.pixels,
                    right: b.pixels,
                    label,
                    score: score * (1 - balance)
                });
            }
        }
    }
    compare(top, 'top');
    compare(bottom, 'bottom');
    compare(all, 'whole');
    return selectDisjointPairs(matches);
}

function selectDisjointPairs(matches: Match[]) {
    const used = new Set<number>();
    const result: Match[] = [];
    for (const match of matches.sort((a, b) => b.score - a.score)) {
        if (match.left.some((p) => used.has(p)) || match.right.some((p) => used.has(p))) {
            continue;
        }
        for (const p of [...match.left, ...match.right]) {
            used.add(p);
        }
        result.push(match);
        if (result.length === 8) {
            break;
        }
    }
    return result;
}
