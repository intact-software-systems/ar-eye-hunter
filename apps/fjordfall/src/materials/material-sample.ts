import { GRID_SIZE, type Sketch } from '../drawing/extrusion.ts';
import { palette } from '../drawing/palette.ts';
import { projectBlocks, type sides } from '../layers/block-projections.ts';
import type { WorldObject } from '../world/fjord-world.ts';

export function materialSample(sketch: Sketch, item: WorldObject | undefined, side: typeof sides[number]) {
    const projection = item ? projectBlocks(item)[side] : undefined;
    const inks = projection
        ? projection.blocks.map((block) => block < 0 ? 0 : projection.visible.cells[block])
        : sketch.grid;
    return {
        width: projection?.width ?? GRID_SIZE,
        height: projection?.height ?? GRID_SIZE,
        inks,
        used: [...new Set(inks.filter(Boolean))]
    };
}
export function favouriteInks(entries: readonly (readonly [string, unknown])[]) {
    return entries.flatMap(([key, active]) => {
        const ink = Number(key);
        return active === true && String(ink) === key && Number.isInteger(ink) && ink > 0 && ink <= palette.length
            ? [ink]
            : [];
    }).sort((a, b) => a - b);
}
