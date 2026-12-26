import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { GRID_SIZE, type Sketch } from '../../drawing/extrusion.ts';
import { palette } from '../../drawing/palette.ts';
import { projectBlocks, type sides } from '../../layers/projection/block-projections.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export function materialSample(sketch: Sketch, item: WorldObject | undefined, side: typeof sides[number]) {
    const projection = item ? projectBlocks(item)[side] : undefined;
    const inks = projection?.inks ?? sketch.grid;
    return {
        width: projection?.width ?? GRID_SIZE,
        height: projection?.height ?? GRID_SIZE,
        inks,
        used: [...new Set(inks.filter(Boolean))]
    };
}
export function favouriteInks(entries: readonly (readonly [string, ApiJsonValue])[]) {
    return entries.flatMap(([key, active]) => {
        const ink = Number(key);
        return active === true && String(ink) === key && Number.isInteger(ink) && ink > 0 && ink <= palette.length
            ? [ink]
            : [];
    }).sort((a, b) => a - b);
}
