import {
    AREA,
    computeVolume,
    MAX_DEPTH,
    type Sketch
} from '../extrusion.ts';
import { raisedPaint } from './raised-paint.ts';
import { computeRoundSections } from './round-sections.ts';
import { toTrimmedSketch } from './shape-presets.ts';

export interface ToyForms {
    readonly sculpt: Sketch;
    readonly plush: Sketch;
    readonly canProject: boolean;
}

export function computeToyForms(source: Sketch, frontOnly: boolean, flatPaint = false): ToyForms {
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
