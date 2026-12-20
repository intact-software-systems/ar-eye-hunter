import {
    AREA,
    GRID_SIZE,
    type Sketch
} from '../extrusion.ts';
export function roundSketch(sketch: Sketch, bevelOnly = false) {
    const overrides: Record<number, number> = {};
    const { grid, depth } = sketch;
    for (let i = 0; i < AREA; i++) {
        if (!grid[i]) {
            continue;
        }
        const x = i % GRID_SIZE;
        for (let inset = 1; inset < depth / 2 && (!bevelOnly || inset === 1); inset++) {
            if (
                x >= inset && x + inset < GRID_SIZE && grid[i - inset] && grid[i + inset] &&
                grid[i - inset * GRID_SIZE] && grid[i + inset * GRID_SIZE]
            ) {
                continue;
            }
            const end = bevelOnly ? 0 : Math.floor((depth - 1) / 2) - inset;
            for (let layer = 0; layer <= end; layer++) {
                overrides[i + layer * AREA] = 0;
                overrides[i + (depth - layer - 1) * AREA] = 0;
            }
            break;
        }
    }
    return { ...sketch, overrides };
}
