import {
    AREA,
    computeVolume,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import { floodPixels, neighbours } from '../../drawing/outline-regions.ts';
import { visibleSurface } from '../../drawing/sculpt/block-stroke.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export function paintedSurface(item: WorldObject) {
    const { cells } = visibleSurface(computeVolume(item.sketch), item.parts ?? []);
    const grid = Array<number>(AREA).fill(0);
    cells.forEach((ink, block) => {
        if (ink) {
            grid[block % AREA] = ink;
        }
    });
    return { cells, grid };
}

function wheelBounds(pixels: Set<number>) {
    let left = GRID_SIZE, right = 0, top = GRID_SIZE, bottom = 0;
    for (const pixel of pixels) {
        left = Math.min(left, pixel % GRID_SIZE);
        right = Math.max(right, pixel % GRID_SIZE);
        top = Math.min(top, Math.floor(pixel / GRID_SIZE));
        bottom = Math.max(bottom, Math.floor(pixel / GRID_SIZE));
    }
    const width = right - left + 1;
    const height = bottom - top + 1;
    const centre = Math.floor((top + bottom) / 2) * GRID_SIZE + Math.floor((left + right) / 2);
    return { pixels, centre, width, round: Math.abs(width - height) <= width * .25 };
}

// A diagonal can complete a thin rim but can also lead into a bumper.
// Only expand a selection that still looks like a wheel around the marked hub.
function wheelPatch(start: number, includes: (pixel: number) => boolean, marked = false) {
    const edge = wheelBounds(floodPixels([start], includes));
    if (edge.width >= 4 && edge.round) {
        return edge;
    }
    const corners = wheelBounds(floodPixels([start], includes, 'corner'));
    const { centre, round } = corners;
    const centred = Math.abs(centre % GRID_SIZE - start % GRID_SIZE) <= 1 &&
        Math.abs(Math.floor(centre / GRID_SIZE) - Math.floor(start / GRID_SIZE)) <= 1;
    return round && (!marked || centred) ? corners : edge;
}

export function wheelPixels(grid: readonly number[], joint: number) {
    // A partly painted tyre can border both the hub and body colours.
    // Match a complete lower rim by its centre before selecting a hub alone.
    const bottom = Math.floor(grid.findLastIndex(Boolean) / GRID_SIZE);
    const foot = bottom * GRID_SIZE + joint % GRID_SIZE;
    if (grid[foot]) {
        const tyre = wheelPatch(foot, (pixel) => grid[pixel] === grid[foot]);
        if (tyre.round && tyre.width >= 4 && tyre.centre === joint) {
            const x = joint % GRID_SIZE;
            const row = Math.floor(joint / GRID_SIZE);
            const hub = floodPixels([joint], (i) =>
                grid[i] === grid[joint] &&
                Math.hypot(i % GRID_SIZE - x, Math.floor(i / GRID_SIZE) - row) < tyre.width / 2);
            for (const pixel of hub) {
                tyre.pixels.add(pixel);
            }
            return tyre.pixels;
        }
    }
    const hub = wheelPatch(joint, (pixel) => !!grid[pixel] && grid[pixel] === grid[joint], true).pixels;
    const rim = new Set<number>();
    for (const pixel of hub) {
        for (const neighbour of neighbours(pixel)) {
            if (!grid[neighbour]) {
                return hub;
            }
            if (!hub.has(neighbour)) {
                rim.add(neighbour);
            }
        }
    }
    // Extend a hub into its enclosing tyre only when the entire rim has one colour.
    const [start] = rim;
    if (start === undefined || [...rim].some((pixel) => grid[pixel] !== grid[start])) {
        return hub;
    }
    return wheelPatch(joint, (pixel) => hub.has(pixel) || grid[pixel] === grid[start], true).pixels;
}

// Suggest a pair only when the bottom of the drawing rests on two
// similarly sized patches. The maker can always mark different hubs.
export function wheelCentres(item: WorldObject) {
    if (item.parts?.length) {
        return;
    }
    const { grid } = paintedSurface(item);
    const bottom = Math.floor(grid.findLastIndex(Boolean) / GRID_SIZE);
    if (bottom < 3) {
        return;
    }
    const seen = new Set<number>();
    const hubs: number[] = [];
    let diameter = 0;
    for (let pixel = bottom * GRID_SIZE; pixel < (bottom + 1) * GRID_SIZE; pixel++) {
        if (!grid[pixel] || seen.has(pixel)) {
            continue;
        }
        const { pixels, centre: hub, width, round } = wheelPatch(pixel, (i) => grid[i] === grid[pixel]);
        for (const i of pixels) {
            seen.add(i);
        }
        if (width < 4 || !round || (diameter && Math.abs(width - diameter) > diameter * .25)) {
            return;
        }
        if (!grid[hub]) {
            return;
        }
        diameter = width;
        hubs.push(hub);
    }
    return hubs.length === 2 ? hubs : undefined;
}
