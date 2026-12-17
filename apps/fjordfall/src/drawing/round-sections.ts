import { AREA, GRID_SIZE } from './extrusion.ts';

interface RoundSections {
    readonly widths: Float64Array;
    readonly diameter: number;
}

export function computeRoundSections(grid: readonly number[]): RoundSections {
    const empty = Float64Array.from(grid, (ink) => ink ? Infinity : 0);
    const distances = computeSquaredDistance(empty);
    const spheres = new Float64Array(AREA);
    for (let i = 0; i < AREA; i++) {
        if (!grid[i]) {
            continue;
        }
        // Each sphere ends half a cell before the nearest empty centre, including off-board cells.
        const x = i % GRID_SIZE;
        const y = Math.floor(i / GRID_SIZE);
        const clearance = Math.min(Math.sqrt(distances[i]), x + 1, GRID_SIZE - x, y + 1, GRID_SIZE - y);
        spheres[i] = -((clearance - 0.5) ** 2);
    }

    // The union has squared half-width max(radius² - planar distance²) at each pixel.
    const widths = computeSquaredDistance(spheres).map((distance) => 2 * Math.sqrt(-distance));
    return { widths, diameter: Math.max(...widths) };
}

// A transpose after each row pass applies the same minimum over both axes in O(side³).
function computeSquaredDistance(values: Float64Array) {
    let field = values;
    for (let pass = 0; pass < 2; pass++) {
        const next = new Float64Array(AREA);
        for (let i = 0; i < AREA; i++) {
            const x = i % GRID_SIZE;
            const y = Math.floor(i / GRID_SIZE);
            let best = field[i];
            for (let j = 0; j < GRID_SIZE; j++) {
                best = Math.min(best, field[i - x + j] + (x - j) ** 2);
            }
            next[x * GRID_SIZE + y] = best;
        }
        field = next;
    }
    return field;
}
