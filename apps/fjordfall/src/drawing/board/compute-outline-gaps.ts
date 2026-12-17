import { GRID_SIZE } from '../extrusion.ts';
import {
    computeExterior,
    floodPixels,
    neighbours
} from '../outline-regions.ts';

type GapScope = 'exterior' | 'all pockets';

interface Bridge {
    readonly ink: number;
    readonly pixels: readonly number[];
}

interface OutlineGaps {
    readonly grid: number[];
    readonly gaps: readonly number[];
}

export function computeOutlineGaps(original: readonly number[], tolerance: 1 | 2, scope: GapScope): OutlineGaps {
    const isolated = computeIsolatedBridges(original, tolerance, scope);
    const grid = original.slice();
    if (!isolated.length) {
        return { grid, gaps: [] };
    }
    for (const { pixels, ink } of isolated) {
        pixels.forEach((pixel) => {
            grid[pixel] = ink;
        });
    }

    // A real seam separates two distinct empty regions, even inside another outline.
    const regions = computeEmptyRegions(grid);
    const gaps: number[] = [];
    for (const { pixels } of isolated) {
        if (pixels.every((pixel) => separatesPocket(pixel, regions, scope))) {
            gaps.push(...pixels);
            continue;
        }
        for (const pixel of pixels) {
            grid[pixel] = 0;
        }
    }
    return { grid, gaps: gaps.sort((a, b) => a - b) };
}

function computeIsolatedBridges(original: readonly number[], tolerance: 1 | 2, scope: GapScope) {
    const outside = computeExterior(original);
    const search = scope === 'exterior' ? outside : original.keys();
    const candidates: Bridge[] = [];
    for (const pixel of search) {
        if (original[pixel]) {
            continue;
        }
        for (const step of [1, GRID_SIZE]) {
            const bridge = computeBridge(original, { pixel, step, tolerance });
            if (bridge && (outside.has(pixel) || continuesStroke(original, bridge, step))) {
                candidates.push(bridge);
            }
        }
    }

    // Adjacent independent bridges suggest a corner or crossing, not a clear break.
    const proposed = new Set(candidates.flatMap(({ pixels }) => pixels));
    return candidates.filter(({ pixels }) =>
        pixels.every((pixel) => neighbours(pixel).every((next) => !proposed.has(next) || pixels.includes(next)))
    );
}

// Opposing walls of a narrow pocket can look like a break. Require a free end along the seam.
function continuesStroke(grid: readonly number[], { ink, pixels }: Bridge, step: number) {
    const before = pixels[0] - step;
    const after = pixels[pixels.length - 1] + step;
    return [before, after].some((end) => {
        const painted = neighbours(end).filter((next) => grid[next]);
        const continuation = end === before ? end - step : end + step;
        return painted.length === 1 && painted[0] === continuation && grid[continuation] === ink;
    });
}

function computeEmptyRegions(grid: readonly number[]) {
    const regions = new Map<number, number>();
    for (const pixel of computeExterior(grid)) {
        regions.set(pixel, -1);
    }
    for (const pixel of grid.keys()) {
        if (grid[pixel] || regions.has(pixel)) {
            continue;
        }
        for (const member of floodPixels([pixel], (next) => !grid[next])) {
            regions.set(member, pixel);
        }
    }
    return regions;
}

function separatesPocket(pixel: number, regions: ReadonlyMap<number, number>, scope: GapScope) {
    const adjacent = new Set(neighbours(pixel).map((next) => next < 0 ? -1 : regions.get(next)));
    adjacent.delete(undefined);
    return adjacent.size === 2 && (scope === 'all pockets' || adjacent.has(-1));
}

interface GapStart {
    readonly pixel: number;
    readonly step: number;
    readonly tolerance: 1 | 2;
}

function computeBridge(grid: readonly number[], { pixel, step, tolerance }: GapStart): Bridge | undefined {
    const horizontal = step === 1;
    const position = horizontal ? pixel % GRID_SIZE : Math.floor(pixel / GRID_SIZE);
    const ink = grid[pixel - step];
    if (!ink || position === 0) {
        return;
    }
    const pixels: number[] = [];
    for (let offset = 0; offset < tolerance && position + offset < GRID_SIZE - 1; offset++) {
        const point = pixel + offset * step;
        const sides = horizontal ? [point - GRID_SIZE, point + GRID_SIZE] : neighbours(point).slice(0, 2);
        if (sides.some((side) => grid[side])) {
            return;
        }
        pixels.push(point);
        if (grid[point + step]) {
            return grid[point + step] === ink ? { ink, pixels } : undefined;
        }
    }
}
