import { AREA, GRID_SIZE } from '../extrusion.ts';

interface RoundColumn {
    readonly width: number;
    readonly diameter: number;
}

export const strokeEffects = ['Spray', 'Light rays', 'Paper only'] as const;

export type ColumnThickness =
    | { readonly kind: 'Thin' | 'Puff' | 'Sharp' | typeof strokeEffects[number]; }
    | (RoundColumn & { readonly kind: 'Tube'; });

interface RoundSections {
    readonly widths: Float64Array;
    readonly diameter: number;
}

export function computeSectionTrim(column: RoundColumn, depth: number, thickness: ColumnThickness | undefined) {
    if (thickness?.kind === 'Sharp') {
        return 0;
    }
    const centre = Math.floor((depth - 1) / 2);
    if (thickness?.kind === 'Thin') {
        return centre;
    }
    const { width, diameter } = thickness?.kind === 'Tube' ? thickness : column;
    const scaled = width * Math.min(1, depth / diameter);
    // Give one-cell antennae a visible tube even when the selected shape has no interior.
    const target = thickness?.kind === 'Tube' ? Math.min(depth, Math.max(3, scaled)) : scaled;
    // Keep a central voxel (two at even depths). Round equal distances toward the fuller profile.
    const trim = Math.min(centre, Math.ceil((depth - target - 1) / 2));
    return thickness?.kind === 'Puff' ? Math.floor(trim / 2) : trim;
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
