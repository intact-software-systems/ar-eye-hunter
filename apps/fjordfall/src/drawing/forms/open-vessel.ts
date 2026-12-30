import {
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH,
    type Sketch
} from '../extrusion.ts';
import type { FamilyChoice } from './shape-family.ts';
import { toTrimmedSketch } from './shape-presets.ts';

export function openVessel(source: Sketch, { point, wall }: FamilyChoice): Sketch | string {
    const { grid } = source;
    if (!grid[point]) {
        return 'Tap the painted top edge to open the rim.';
    }
    const { left, right, top, radius, middle, stride } = vesselRim(grid, point);
    if (grid[top - GRID_SIZE + stride]) {
        return 'Tap the top edge above the body.';
    }
    // Bound the cavity by the contiguous paint on each row. A rounded foot
    // narrows the inside without cutting a hole through the wall or handle.
    const widths = new Map<number, number>();
    let bottom = top;
    for (let row = top; grid[row + stride]; row += GRID_SIZE) {
        let start = stride, end = stride;
        while (start > left && grid[row + start - 1]) {
            start--;
        }
        while (end < right && grid[row + end + 1]) {
            end++;
        }
        const span = Math.min(middle - start, end - middle) + .5;
        if (span <= wall) {
            break;
        }
        widths.set(row, span);
        bottom = row;
    }
    if (radius <= wall + 1 || bottom - top < GRID_SIZE * wall) {
        return 'Choose a wider rim above a solid body.';
    }
    const depth = Math.min(MAX_DEPTH, Math.ceil(radius) * 2);
    const base = { ...source, depth, overrides: {} };
    const { cells } = computeVolume(base);
    for (let i = 0; i < cells.length; i++) {
        if (!cells[i]) {
            continue;
        }
        const pixel = i % AREA, x = pixel % GRID_SIZE, row = pixel - x;
        const z = Math.abs(Math.floor(i / AREA) + .5 - depth / 2);
        if (row < top || x < left || x > right) {
            if (z >= 1.5) {
                cells[i] = 0;
            }
            continue;
        }
        const distance = Math.hypot((x - middle) / radius, z / (depth / 2));
        const floor = bottom - row < GRID_SIZE * wall;
        const inner = Math.hypot((x - middle) / ((widths.get(row) ?? radius) - wall), z / (depth / 2 - wall));
        if (distance > 1 || (!floor && inner < 1)) {
            cells[i] = 0;
        }
    }
    return toTrimmedSketch(base, cells);
}

function vesselRim(grid: Sketch['grid'], point: number) {
    let left = point % GRID_SIZE, right = left;
    const top = point - left;
    while (left > 0 && grid[top + left - 1]) {
        left--;
    }
    while (right < GRID_SIZE - 1 && grid[top + right + 1]) {
        right++;
    }
    const radius = (right - left + 1) / 2;
    const middle = left + radius - .5;
    const stride = Math.round(middle);
    return { left, right, top, radius, middle, stride };
}
