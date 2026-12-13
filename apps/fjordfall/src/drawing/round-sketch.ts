import { AREA, GRID_SIZE, type Sketch } from './extrusion.ts';
export function roundSketch(sketch: Sketch) {
    const overrides: Record<number, number> = {};
    const { grid, depth } = sketch;
    for (let i = 0; i < AREA; i++) {
        if (!grid[i]) {
            continue;
        }
        const x = i % GRID_SIZE;
        for (let inset = 1; inset < depth / 2; inset++) {
            if (
                x >= inset && x + inset < GRID_SIZE && grid[i - inset] && grid[i + inset] &&
                grid[i - inset * GRID_SIZE] && grid[i + inset * GRID_SIZE]
            ) {
                continue;
            }
            for (let layer = 0; layer <= Math.floor((depth - 1) / 2) - inset; layer++) {
                overrides[i + layer * AREA] = 0;
                overrides[i + (depth - layer - 1) * AREA] = 0;
            }
            break;
        }
    }
    return { ...sketch, overrides };
}
