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
    // Flood from exposed paint, then extend the nearest body colour behind nested marks.
    const body = new Set<number>();
    for (const [pixel, ink] of grid.entries()) {
        if (ink && !body.has(pixel) && neighbours(pixel).some((i) => !grid[i])) {
            for (const member of floodPixels([pixel], (i) => grid[i] === ink)) {
                body.add(member);
            }
        }
    }
    const raised = new Map<number, number>();
    for (const pixel of body) {
        for (const next of neighbours(pixel)) {
            if (grid[next] && !body.has(next)) {
                body.add(next);
                raised.set(next, raised.get(pixel) ?? grid[pixel]);
            }
        }
    }
    return raised;
}

export function computeToyForms(source: Sketch, frontOnly: boolean, flatPaint = false) {
    const { grid } = source;
    const { widths, diameter } = computeRoundSections(grid);
    const raised = flatPaint ? new Map<number, number>() : raisedPaint(grid);
    const depth = Math.min(MAX_DEPTH, Math.max(3, Math.round(diameter) + (raised.size ? 2 : 0)));
    function form(plush: boolean) {
        const body = { ...source, depth, overrides: {} };
        const { cells } = computeVolume(body);
        const bodyDepth = raised.size ? depth - 2 : depth;
        const overrides: Record<number, number> = {};
        for (const [pixel, ink] of grid.entries()) {
            if (!ink) {
                continue;
            }
            // Scale full lobes to the available depth. Keep thin strokes connected at the centre.
            const fraction = widths[pixel] / diameter;
            const width = Math.max(
                2,
                (plush ? Math.sqrt(fraction) : flatPaint ? fraction ** 1.45 : fraction) * bodyDepth
            );
            const trim = Math.max(0, Math.round((depth - width) / 2) - (raised.has(pixel) ? 1 : 0));
            const surround = raised.get(pixel);
            if (frontOnly && surround) {
                // Keep the original paint on the front cap and continue the surrounding colour behind it.
                const rear = Math.min(Math.floor((depth - 1) / 2), trim + 1);
                for (let z = trim; z < depth - trim - 1; z++) {
                    overrides[pixel + z * AREA] = z < rear ? 0 : surround;
                }
            }
            for (let layer = 0; layer < trim; layer++) {
                cells[pixel + AREA * layer] = 0;
                cells[pixel + AREA * (depth - layer - 1)] = 0;
            }
        }
        return toTrimmedSketch({ ...body, overrides }, cells);
    }
    return { sculpt: form(false), plush: form(true), canProject: raised.size > 0 };
}
