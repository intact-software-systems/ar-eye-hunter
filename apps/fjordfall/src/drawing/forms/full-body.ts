import { wheelCentres, wheelPixels } from '../../abilities/travel/wheel-pixels.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import {
    AREA,
    computeVolume,
    MAX_DEPTH
} from '../extrusion.ts';
import { computeRoundSections } from './round-sections.ts';
import { toTrimmedSketch } from './shape-presets.ts';

// Grow a solid core around broad strokes. Leave empty columns untouched
// and taper thin tips instead of scaling every stroke to the same depth.
export function fullBody(item: WorldObject) {
    const { grid } = item.sketch;
    const { widths, diameter } = computeRoundSections(grid);
    if (diameter < 5) {
        return;
    }
    const base = { ...item.sketch, depth: MAX_DEPTH, overrides: {} };
    const { cells } = computeVolume(base);
    const tyres = new Set<number>();
    const hubs = wheelCentres(item);
    // A narrow bicycle frame would miss both tyres. Leave its single
    // central wheel intact unless both hubs can reach the outside tracks.
    for (const hub of hubs?.every((pixel) => widths[pixel] >= MAX_DEPTH / 2) ? hubs : []) {
        for (const pixel of wheelPixels(grid, hub)) {
            tyres.add(pixel);
        }
    }
    for (const [pixel, ink] of grid.entries()) {
        if (!ink) {
            continue;
        }
        const half = Math.ceil(widths[pixel] * .85);
        for (let z = 0; z < MAX_DEPTH; z++) {
            const rim = Math.min(z, MAX_DEPTH - z - 1);
            if (tyres.has(pixel) ? rim >= 4 : rim + half < MAX_DEPTH / 2) {
                cells[z * AREA + pixel] = 0;
            }
        }
    }
    return toTrimmedSketch(base, cells);
}
