import {
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH,
    type Sketch
} from '../extrusion.ts';
import { floodPixels } from '../outline-regions.ts';
import { toTrimmedSketch } from './shape-presets.ts';

function rowShape(grid: Sketch['grid'], row: number) {
    let span = 0, segments = 0, width = 0;
    for (let x = 0; x < GRID_SIZE; x++) {
        if (!grid[row * GRID_SIZE + x]) {
            width = 0;
            continue;
        }
        if (!width) {
            segments++;
        }
        span = Math.max(span, ++width);
    }
    return { span, segments };
}

// Only separate tips that stay apart below this row. A window rejoins
// at its sill, so its two sides stay in the same plane.
function branches(grid: Sketch['grid'], row: number) {
    const start = row * GRID_SIZE;
    const seen = new Set<number>();
    const arms: Set<number>[] = [];
    for (let i = start; i < start + GRID_SIZE; i++) {
        if (!grid[i] || seen.has(i) || !grid[i - GRID_SIZE]) {
            continue;
        }
        const arm = floodPixels([i], (pixel) => pixel >= start && !!grid[pixel]);
        for (const pixel of arm) {
            seen.add(pixel);
        }
        if ([...arm].some((pixel) => pixel >= start + GRID_SIZE * 3)) {
            arms.push(arm);
        }
    }
    return arms;
}

// The Round preview has single-ink columns centred in depth. Reuse
// those columns outside the chosen band and leave empty pixels empty.
export function depthVariants(round: Sketch) {
    const { cells, minRow, maxRow } = computeVolume(round);
    const rows = Array.from({ length: GRID_SIZE }, (_, y) => rowShape(round.grid, y));
    const widest = Math.max(...rows.map((row) => row.span));
    const middle = rows.findIndex((row) => row.span === widest);
    let start = middle, end = middle;
    while (rows[start - 1]?.span >= widest * .85) {
        start--;
    }
    while (rows[end + 1]?.span >= widest * .85) {
        end++;
    }
    const shelf = widest >= 2 * (end - start + 1) && start > minRow && end < maxRow && rows[end + 1].segments >= 2;
    const variants: { band?: Sketch; fan?: Sketch; } = {};
    const base = { ...round, depth: MAX_DEPTH, overrides: {} };
    const shift = Math.floor((MAX_DEPTH - round.depth) / 2);
    if (shelf) {
        const band = new Uint8Array(MAX_DEPTH * AREA);
        band.set(cells, shift * AREA);
        for (let y = start; y <= end; y++) {
            const offset = y * GRID_SIZE;
            const strip = round.grid.slice(offset, offset + GRID_SIZE);
            for (let z = 0; z < MAX_DEPTH; z++) {
                band.set(strip, z * AREA + offset);
            }
        }
        variants.band = toTrimmedSketch(base, band);
    }
    for (let row = minRow + 1; row <= maxRow - 3; row++) {
        if (rows[row].segments < 3) {
            continue;
        }
        const arms = branches(round.grid, row);
        if (arms.length < 3) {
            continue;
        }
        const fan = new Uint8Array(MAX_DEPTH * AREA);
        fan.set(cells, shift * AREA);
        // Group the arc into three bands to leave air between tips in side view.
        for (const [index, arm] of arms.entries()) {
            const direction = Math.round(Math.cos(Math.PI * index / (arms.length - 1)));
            for (const pixel of arm) {
                const distance = Math.floor(pixel / GRID_SIZE) - row + 1;
                const centre = MAX_DEPTH / 2 + direction * Math.min(6, distance);
                for (let z = 0; z < MAX_DEPTH; z++) {
                    const from = z - centre + MAX_DEPTH / 2;
                    const width = Math.max(2, MAX_DEPTH - 2 * distance);
                    fan[z * AREA + pixel] = Math.abs(z + .5 - centre) <= width / 2 ? fanInk(from) : 0;
                }
                function fanInk(from: number) {
                    return cells[(from - shift) * AREA + pixel] ||
                        ((from === MAX_DEPTH / 2 - 1 || from === MAX_DEPTH / 2) ? round.grid[pixel] : 0);
                }
            }
        }
        variants.fan = toTrimmedSketch(base, fan);
        break;
    }
    return variants;
}
