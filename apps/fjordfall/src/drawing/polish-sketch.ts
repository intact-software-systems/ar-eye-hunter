import {
    AREA,
    computeVolume,
    MAX_DEPTH,
    type Sketch
} from './extrusion.ts';
import { floodPixels, neighbours } from './outline-regions.ts';
import { computeRoundSections } from './round-sections.ts';
import { toTrimmedSketch } from './shape-presets.ts';

// Inset patches such as eyes or a badge can stand proud without thickening the silhouette.
function raisedPaint(grid: readonly number[]) {
    const seen = new Set<number>();
    const raised = new Set<number>();
    for (const [pixel, ink] of grid.entries()) {
        if (!ink || seen.has(pixel)) {
            continue;
        }
        const patch = floodPixels([pixel], (i) => grid[i] === ink);
        let enclosed = true;
        for (const i of patch) {
            seen.add(i);
            if (neighbours(i).some((next) => !grid[next])) {
                enclosed = false;
            }
        }
        if (enclosed) {
            for (const i of patch) {
                raised.add(i);
            }
        }
    }
    return raised;
}

export function polishSketch(source: Sketch): Sketch {
    const { grid } = source;
    const { widths, diameter } = computeRoundSections(grid);
    const raised = raisedPaint(grid);
    const depth = Math.min(MAX_DEPTH, Math.max(3, Math.round(diameter) + (raised.size ? 2 : 0)));
    const body = { ...source, depth, overrides: {} };
    const { cells } = computeVolume(body);
    const bodyDepth = raised.size ? depth - 2 : depth;
    for (const [pixel, ink] of grid.entries()) {
        if (!ink) {
            continue;
        }
        // Scale full lobes to the available depth. Keep thin strokes connected at the centre.
        const width = Math.max(2, widths[pixel] * bodyDepth / diameter);
        const trim = Math.max(0, Math.round((depth - width) / 2) - (raised.has(pixel) ? 1 : 0));
        for (let layer = 0; layer < trim; layer++) {
            cells[pixel + AREA * layer] = 0;
            cells[pixel + AREA * (depth - layer - 1)] = 0;
        }
    }
    return toTrimmedSketch(body, cells);
}
