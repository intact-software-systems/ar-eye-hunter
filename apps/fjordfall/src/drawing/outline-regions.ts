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
}

export function computeOutlineRegions(drawing: Drawing): readonly OutlineRegion[] {
    const { grid } = drawing;
    const visited = computeExterior(grid);
    const boundary = borderPixels();
    for (const pixel of visited) {
        boundary.push(...neighbours(pixel));
    }
    const outerInk = new Set(floodPixels(grid, boundary, true));
    const regions: OutlineRegion[] = [];
    for (let id = 0; id < AREA; id++) {
        if (grid[id] || visited.has(id)) {
            continue;
        }
        const pixels = floodPixels(grid, [id], false);
        for (const pixel of pixels) {
            visited.add(pixel);
        }
        const nested = !pixels.some((pixel) => neighbours(pixel).some((next) => outerInk.has(next)));
        regions.push({ id, pixels, nested });
    }
    return regions;
}

export function neighbours(i: number) {
    return [adjacentCell(i, 0), adjacentCell(i, 1), adjacentCell(i, 2), adjacentCell(i, 3)];
}

// Seeding every edge from one virtual empty border also reaches disconnected bays.
export function computeExterior(grid: readonly number[]) {
    return new Set(floodPixels(grid, borderPixels(), false));
}

function borderPixels() {
    const border: number[] = [];
    for (let i = 0; i < GRID_SIZE; i++) {
        border.push(i, AREA - 1 - i, i * GRID_SIZE, (i + 1) * GRID_SIZE - 1);
    }
    return border;
}

function floodPixels(grid: readonly number[], seeds: readonly number[], painted: boolean) {
    const visited = new Set<number>();
    const queue: number[] = [];
    function visit(pixel: number) {
        if (pixel >= 0 && pixel < AREA && Boolean(grid[pixel]) === painted && !visited.has(pixel)) {
            visited.add(pixel);
            queue.push(pixel);
        }
    }
    seeds.forEach(visit);
    for (const pixel of queue) {
        neighbours(pixel).forEach(visit);
    }
    return queue;
}
