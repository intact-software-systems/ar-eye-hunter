import type { Drawing } from '../layers/drawing-layers.ts';
import {
    adjacentCell,
    AREA,
    GRID_SIZE
} from './extrusion.ts';

export interface OutlineRegion {
    readonly id: number;
    readonly pixels: readonly number[];
    readonly nested: boolean;
    readonly keepOpen: boolean;
}

export function computeOutlineRegions(drawing: Drawing): readonly OutlineRegion[] {
    const { grid } = drawing;
    const visited = computeExterior(grid);
    const boundary = borderPixels();
    for (const pixel of visited) {
        boundary.push(...neighbours(pixel));
    }
    const outerInk = floodPixels(boundary, (pixel) => Boolean(grid[pixel]));
    const body = computePaintedBody(grid);
    const regions: OutlineRegion[] = [];
    for (let id = 0; id < AREA; id++) {
        if (grid[id] || visited.has(id)) {
            continue;
        }
        const pixels = [...floodPixels([id], (pixel) => !grid[pixel])];
        for (const pixel of pixels) {
            visited.add(pixel);
        }
        const rim = pixels.flatMap(neighbours);
        const nested = !rim.some((pixel) => outerInk.has(pixel));
        const keepOpen = nested || rim.some((pixel) => body.has(pixel));
        regions.push({ id, pixels, nested, keepOpen });
    }
    return regions;
}

// A solid brush footprint distinguishes a painted body with openings from a thin outline.
// Follow the attached ink so a one-pixel handle stays open even far from the body.
function computePaintedBody(grid: readonly number[]) {
    const seeds: number[] = [];
    for (let pixel = GRID_SIZE; pixel < AREA - GRID_SIZE; pixel++) {
        const x = pixel % GRID_SIZE;
        if (!grid[pixel] || x === 0 || x === GRID_SIZE - 1) {
            continue;
        }
        if ([pixel - GRID_SIZE, pixel, pixel + GRID_SIZE].every((i) => grid[i - 1] && grid[i] && grid[i + 1])) {
            seeds.push(pixel);
        }
    }
    return floodPixels(seeds, (pixel) => Boolean(grid[pixel]));
}

export function neighbours(i: number) {
    return [adjacentCell(i, 0), adjacentCell(i, 1), adjacentCell(i, 2), adjacentCell(i, 3)];
}

// Seeding every edge from one virtual empty border also reaches disconnected bays.
export function computeExterior(grid: readonly number[]) {
    return floodPixels(borderPixels(), (pixel) => !grid[pixel]);
}

function borderPixels() {
    const border: number[] = [];
    for (let i = 0; i < GRID_SIZE; i++) {
        border.push(i, AREA - 1 - i, i * GRID_SIZE, (i + 1) * GRID_SIZE - 1);
    }
    return border;
}

export function floodPixels(
    seeds: readonly number[],
    includes: (pixel: number) => boolean,
    connection: 'edge' | 'corner' = 'edge'
) {
    const visited = new Set<number>();
    function visit(pixel: number) {
        if (pixel >= 0 && pixel < AREA && !visited.has(pixel) && includes(pixel)) {
            visited.add(pixel);
        }
    }
    seeds.forEach(visit);
    for (const pixel of visited) {
        neighbours(pixel).forEach(visit);
        if (connection === 'corner') {
            for (const side of [adjacentCell(pixel, 0), adjacentCell(pixel, 1)]) {
                if (side >= 0) {
                    visit(side - GRID_SIZE);
                    visit(side + GRID_SIZE);
                }
            }
        }
    }
    return visited;
}
