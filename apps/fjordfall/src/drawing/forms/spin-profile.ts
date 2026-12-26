import {
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH,
    type Sketch
} from '../extrusion.ts';

// Each painted row supplies the outside radius and pigment for one ring.
// Keep the half drawing on paper. The same block overrides as sculpting
// describe the second half, floor and cavity in the accepted model.
export function spinProfile(
    source: Sketch,
    { axis, wall, open }: { readonly axis: number; readonly wall: number; readonly open: boolean; }
): Sketch | string {
    const { minRow, maxRow } = computeVolume(source);
    if (maxRow - minRow < wall || axis < 0 || axis >= GRID_SIZE) {
        return 'Draw a taller line and choose its centre.';
    }
    const rings = [];
    let widest = 0;
    for (let row = minRow; row <= maxRow; row++) {
        let radius = 0;
        let ink = 0;
        for (let x = 0; x < GRID_SIZE; x++) {
            const colour = source.grid[row * GRID_SIZE + x];
            const r = Math.abs(x - axis) + .5;
            if (colour && r > radius) {
                radius = r;
                ink = colour;
            }
        }
        if (!ink) {
            return 'Join the gaps along your profile.';
        }
        if (axis - radius < -.5 || axis + radius > GRID_SIZE - .5) {
            return 'Move the spin line closer to the middle.';
        }
        if (row === minRow && open && radius <= wall + .5) {
            return 'Widen the opening or choose a thinner wall.';
        }
        widest = Math.max(radius, widest);
        rings.push({ row, radius, ink });
    }
    const depth = Math.min(MAX_DEPTH, 2 * widest);
    const overrides: Record<number, number> = {};
    for (const { row, radius, ink } of rings) {
        let supported = row === minRow;
        const solid = maxRow - row < wall || (!open && row - minRow < wall);
        const half = Math.min(radius, depth / 2);
        for (let z = 0; z < depth; z++) {
            for (let x = 0; x < GRID_SIZE; x++) {
                const pixel = row * GRID_SIZE + x;
                const distance = Math.hypot((x - axis) / radius, (z + .5 - depth / 2) / half);
                const inside = distance <= 1 && (solid || distance >= 1 - wall / half);
                const colour = inside ? ink : 0;
                const above = pixel + z * AREA - GRID_SIZE;
                if (inside && (overrides[above] ?? source.grid[pixel - GRID_SIZE])) {
                    supported = true;
                }
                if (colour !== source.grid[pixel]) {
                    overrides[pixel + z * AREA] = colour;
                }
            }
        }
        if (!supported) {
            return 'Soften the bend or thicken the wall to join the rings.';
        }
    }
    return { ...source, depth, overrides };
}
