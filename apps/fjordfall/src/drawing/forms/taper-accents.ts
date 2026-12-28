import {
    AREA,
    computeVolume,
    GRID_SIZE,
    type Sketch
} from '../extrusion.ts';
import { floodPixels } from '../outline-regions.ts';
import { toTrimmedSketch } from './shape-presets.ts';

// A narrow upright stripe between two matching lobes suggests wings.
// Check the silhouette, not the colours of the two sides. Preserve uneven decoration.
function wingAxis(grid: Sketch['grid'], body: ReadonlySet<number>) {
    const columns = [...body].map((pixel) => pixel % GRID_SIZE);
    const minX = Math.min(...columns), maxX = Math.max(...columns);
    if (maxX - minX < 15) {
        return;
    }
    const minRow = Math.floor(Math.min(...body) / GRID_SIZE);
    const maxRow = Math.floor(Math.max(...body) / GRID_SIZE);
    const axis = (minX + maxX) / 2;
    let pairs = 0;
    let spine = 0;
    let painted = 0;
    let separated = 0;
    for (let y = minRow; y <= maxRow; y++) {
        const row = y * GRID_SIZE;
        const middle = row + Math.floor(axis);
        const centre = body.has(middle) ? grid[middle] : 0;
        let pair = false;
        for (let x = minX; x <= maxX; x++) {
            if (body.has(row + x)) {
                painted++;
                if (body.has(row + minX + maxX - x)) {
                    pairs++;
                    pair ||= x < axis - 7;
                }
            }
        }
        if (pair && (!centre || (!grid[middle - 3] && !grid[middle + 3]))) {
            separated++;
        }
        if (centre && centre !== grid[middle - 3] && centre !== grid[middle + 3]) {
            spine++;
        }
    }
    const height = maxRow - minRow + 1;
    if (pairs > painted * .8 && separated > height / 8 && spine > height / 3) {
        return axis;
    }
}

// A solid fin needs its own ink, a broad base and a wider body beneath it.
// Ignore detached decorations when measuring the main silhouette.
function dorsalFin(grid: Sketch['grid'], body: ReadonlySet<number>) {
    const top = Math.min(...body);
    const patch = floodPixels([top], (pixel) => grid[pixel] === grid[top]);
    const bottom = Math.floor(Math.max(...patch) / GRID_SIZE);
    const height = bottom - Math.floor(top / GRID_SIZE) + 1;
    if (height < 6 || patch.size < height * 4 || patch.size * 3 > body.size) {
        return;
    }
    const width = [...patch].filter((pixel) => Math.floor(pixel / GRID_SIZE) === bottom).length;
    if (width < 5) {
        return;
    }
    const below = [...body].filter((pixel) => Math.floor(pixel / GRID_SIZE) === bottom + 1).length;
    if (below > width * 1.4) {
        return { patch, bottom };
    }
}

export function taperAccents(rounded: Sketch, body: ReadonlySet<number>) {
    const { grid, depth } = rounded;
    const volume = computeVolume(rounded);
    const axis = wingAxis(grid, body);
    const fin = axis === undefined ? dorsalFin(grid, body) : undefined;
    if (axis === undefined && !fin) {
        return rounded;
    }
    for (const pixel of body) {
        const distance = axis !== undefined
            ? Math.abs(pixel % GRID_SIZE - axis)
            : fin?.patch.has(pixel)
            ? fin.bottom - Math.floor(pixel / GRID_SIZE)
            : 0;
        if (!distance) {
            continue;
        }
        // Gradually flare at the root, leaving a shared centre through every painted column.
        const trim = Math.min(Math.floor((depth - 3) / 2), Math.floor(distance));
        for (let z = 0; z < trim; z++) {
            volume.cells[pixel + z * AREA] = 0;
            volume.cells[pixel + (depth - 1 - z) * AREA] = 0;
        }
    }
    return toTrimmedSketch(rounded, volume.cells);
}
