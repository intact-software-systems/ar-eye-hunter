import { AREA, computeVolume, GRID_SIZE, MAX_DEPTH, type Sketch } from './extrusion.ts';
import { computeExterior, floodPixels } from './outline-regions.ts';
import { computeRoundSections } from './round-sections.ts';
import { toTrimmedSketch } from './shape-presets.ts';

export const families = [
    'Freeform',
    'Soft toy',
    'Creature',
    'Bird',
    'Fish',
    'Vehicle',
    'Robot',
    'Building',
    'Vessel',
    'Plant'
] as const;
export type ShapeFamily = typeof families[number];
export interface FamilyChoice {
    readonly family: ShapeFamily;
    readonly point: number;
    readonly wall: number;
}
export function suggestFamily(sketch: Sketch): ShapeFamily {
    const { minX, maxX, minRow, maxRow } = computeVolume(sketch);
    const width = maxX - minX + 1, height = maxRow - minRow + 1;
    const grid = sketch.grid;
    const area = grid.filter(Boolean).length;
    if (area < 20 || width < 4 || height < 4) {
        return 'Freeform';
    }
    const density = area / (width * height);
    const openings = AREA - area - computeExterior(grid).size;
    const top = grid.slice(minRow * GRID_SIZE, (minRow + 1) * GRID_SIZE).filter(Boolean).length;
    if (openings > area * .05 && density > .5 && top > width * .5) {
        return 'Vessel';
    }
    if (density > .85) {
        return width > height * 1.6 ? 'Vehicle' : 'Building';
    }
    if (height > width * 1.4 && density < .45) {
        return 'Plant';
    }
    if (width > height * 1.5 && density > .3) {
        return 'Fish';
    }
    let mirror = 0;
    for (const [i, ink] of grid.entries()) {
        const other = i + minX + maxX - 2 * (i % GRID_SIZE);
        if (ink && grid[other] === ink) {
            mirror++;
        }
    }
    if (mirror > area * .8 && density > .25) {
        return density > .65 ? 'Robot' : 'Soft toy';
    }
    return density > .4 ? 'Creature' : 'Freeform';
}

export function computeFamily(source: Sketch, choice: FamilyChoice): Sketch | string {
    const { family, point } = choice;
    if (family === 'Freeform') {
        return source;
    }
    if (family === 'Vessel') {
        return openVessel(source, choice);
    }
    const { grid } = source;
    const accent = grid[point] ? floodPixels([point], (i) => grid[i] === grid[point]) : undefined;
    const { widths, diameter } = computeRoundSections(grid);
    const depth = Math.max(4, Math.min(MAX_DEPTH, Math.round(diameter)));
    const base = { ...source, depth, overrides: {} };
    const { cells, minX, maxX, minRow, maxRow } = computeVolume(base);
    for (const [pixel, ink] of grid.entries()) {
        if (!ink) {
            continue;
        }
        const x = (pixel % GRID_SIZE - minX) / Math.max(1, maxX - minX);
        const y = (Math.floor(pixel / GRID_SIZE) - minRow) / Math.max(1, maxRow - minRow);
        const fraction = familyDepth(family, widths[pixel] / diameter, { x, y });
        const thickness = accent?.has(pixel) ? .14 : fraction;
        const trim = Math.min(Math.floor((depth - 1) / 2), Math.round(depth * (1 - thickness) / 2));
        for (let z = 0; z < trim; z++) {
            cells[pixel + z * AREA] = 0;
            cells[pixel + (depth - 1 - z) * AREA] = 0;
        }
    }
    return toTrimmedSketch(base, cells);
}
function familyDepth(family: ShapeFamily, local: number, { x, y }: { x: number; y: number; }) {
    switch (family) {
        case 'Soft toy':
            return Math.sqrt(local);
        case 'Creature':
            return local;
        case 'Bird':
            return local * (.3 + .7 * Math.sin(Math.PI * x));
        case 'Fish':
            return local * (1 - .65 * x * x);
        case 'Plant':
            return Math.min(local, .5);
        case 'Vehicle':
            return y < .36 ? .65 : 1;
        case 'Robot':
            return local < .4 ? .5 : 1;
        default:
            return 1;
    }
}

function openVessel(source: Sketch, { point, wall }: FamilyChoice): Sketch | string {
    const { grid } = source;
    if (!grid[point]) {
        return 'Tap the painted top edge to open the rim.';
    }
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
