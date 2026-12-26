import { AREA, GRID_SIZE } from '../../drawing/extrusion.ts';
import { floodPixels } from '../../drawing/outline-regions.ts';

function bounds(pixels: readonly number[]) {
    let left = GRID_SIZE, right = 0, top = GRID_SIZE, bottom = 0;
    for (const point of pixels) {
        const x = point % GRID_SIZE, y = Math.floor(point / GRID_SIZE);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
    }
    return { pixels, left, right, top, bottom, width: right - left + 1, height: bottom - top + 1 };
}

export type Region = ReturnType<typeof bounds>;

function regions(grid: Uint8Array, body: Region, inside: (pixel: number) => boolean) {
    const seen = new Uint8Array(AREA);
    const candidates: Region[] = [];
    // Repeated speckles should not compete with the main features of a large drawing.
    const minimumArea = Math.max(4, body.pixels.length * .01);
    for (let i = 0; i < AREA; i++) {
        if (!grid[i] || seen[i] || !inside(i)) {
            continue;
        }
        const pixels = [...floodPixels([i], (p) => grid[p] === grid[i] && inside(p))];
        for (const p of pixels) {
            seen[p] = 1;
        }
        if (pixels.length < minimumArea) {
            continue;
        }
        const region = bounds(pixels);
        if (region.width > 1 && region.height > 1) {
            candidates.push(region);
        }
    }
    return candidates.sort((a, b) => b.pixels.length - a.pixels.length).slice(0, 48);
}

// Find where the gap between protruding tips closes into the body.
function outerBand(grid: Uint8Array, body: Region, fromTop: boolean) {
    const middle = Math.floor((body.left + body.right) / 2);
    for (let d = 0; d < Math.ceil(body.height * .45); d++) {
        const y = fromTop ? body.top + d : body.bottom - d;
        if (grid[y * GRID_SIZE + middle]) {
            return regions(grid, body, (p) => fromTop ? p < y * GRID_SIZE : p >= (y + 1) * GRID_SIZE);
        }
    }
    return [];
}

export function pigmentRegions(grid: Uint8Array) {
    const body = bounds(Array.from(grid.keys()).filter((i) => grid[i]));
    return {
        body,
        all: regions(grid, body, () => true),
        top: outerBand(grid, body, true),
        bottom: outerBand(grid, body, false)
    };
}
