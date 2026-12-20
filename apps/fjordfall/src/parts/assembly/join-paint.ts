import {
    adjacentCell,
    AREA,
    computeVolume,
    MAX_DEPTH,
    type Volume
} from '../../drawing/extrusion.ts';
import {
    sameFinish,
    withFaceFinishes,
    withFacePaint
} from '../../materials/face-paint.ts';
import { resolvePaintFinish } from '../../materials/finishes/paint-finish.ts';
import type { Assembly } from './invention.ts';

export function joinPaint(
    { base, donor }: Pick<Assembly, 'base' | 'donor'>,
    copy: { samples: ReadonlyMap<number, number>; cells: Volume['cells']; },
    start: number
) {
    const sketch = base.sketch;
    const { grid } = sketch;
    const cells = new Uint8Array(AREA * MAX_DEPTH);
    cells.set(computeVolume(sketch).cells);
    const overrides = { ...sketch.overrides };
    const inks = { ...sketch.faceInks };
    const finishes = { ...sketch.faceFinishes };
    let depth = sketch.depth;
    for (const [block, source] of copy.samples) {
        const target = start + block;
        depth = Math.max(depth, 1 + Math.floor(target / AREA));
        const ink = copy.cells[source];
        cells[target] = ink;
        overrides[target] = ink;
    }
    for (const [block, source] of copy.samples) {
        const target = start + block;
        const ink = cells[target];
        for (let face = 0; face < 6; face++) {
            const from = source * 6 + face;
            const to = target * 6 + face;
            const colour = donor.sketch.faceInks?.[from];
            if (colour) {
                inks[to] = colour;
            }
            const finish = donor.sketch.faceFinishes?.[from];
            if (finish) {
                finishes[to] = finish;
            }
            else if (!cells[adjacentCell(target, face)] && !sameFinish(base, donor, colour ?? ink)) {
                finishes[to] = resolvePaintFinish(donor, colour ?? ink);
            }
        }
    }
    for (let i = sketch.depth * AREA; i < depth * AREA; i++) {
        if (grid[i % AREA] && !cells[i]) {
            overrides[i] = 0;
        }
    }
    const painted = withFacePaint({ ...sketch, depth, overrides }, inks);
    return withFaceFinishes(painted, finishes);
}
