import { computeStroke } from '../board/stroke.ts';
import { AREA, GRID_SIZE } from '../extrusion.ts';
import type { Silhouette } from './silhouette.ts';

// Cross one grid boundary at a time. Diagonal contacts alone leave a split between blocks.
export function* connectedLine(from: number, to: number) {
    let pixel = from;
    const dx = to % GRID_SIZE - from % GRID_SIZE;
    const dy = Math.floor(to / GRID_SIZE) - Math.floor(from / GRID_SIZE);
    const width = Math.abs(dx), height = Math.abs(dy);
    let x = 0, y = 0;
    yield pixel;
    while (x < width || y < height) {
        if ((2 * x + 1) * height < (2 * y + 1) * width) {
            pixel += Math.sign(dx);
            x++;
        }
        else {
            pixel += Math.sign(dy) * GRID_SIZE;
            y++;
        }
        yield pixel;
    }
}

function occupiedDepths(cells: Uint8Array, point: number) {
    const depths: number[] = [];
    for (let block = point; block < cells.length; block += AREA) {
        if (cells[block]) {
            depths.push(Math.floor(block / AREA));
        }
    }
    return depths;
}

function bridge(start: number[], end: number[]) {
    const common = start.filter((z) => end.includes(z));
    if (common.length) {
        return () => common;
    }
    let a = start[0], b = end[0];
    for (const left of start) {
        for (const right of end) {
            if (Math.abs(left - right) < Math.abs(a - b)) {
                a = left;
                b = right;
            }
        }
    }
    // Fill every intermediate depth when adjacent samples are several layers apart.
    const height = (t: number) => Math.round(a * (1 - t) + b * t);
    return (t: number, previous: number) => {
        const low = Math.min(height(t), height(previous));
        const high = Math.max(height(t), height(previous));
        return Array.from({ length: high - low + 1 }, (_, i) => low + i);
    };
}

function connectedPath(points: readonly number[]) {
    const path = [points[0]];
    for (let i = 1; i < points.length; i++) {
        for (const point of connectedLine(points[i - 1], points[i])) {
            if (point !== path.at(-1)) {
                path.push(point);
            }
        }
    }
    return path;
}

export function extendSilhouette({ original, cells, next, edit }: Silhouette) {
    const { points, size, tool } = edit;
    const first = points[0], last = points[points.length - 1];
    const start = occupiedDepths(cells, first);
    const end = occupiedDepths(cells, last);
    if (!start.length) {
        return 'Start on a painted block.';
    }
    if (tool === 'Join' && !end.length) {
        return 'End on a painted block to join.';
    }
    const radius = Math.floor(size / 2);
    const inside = (n: number) => n >= radius && n < GRID_SIZE - radius;
    if (points.some((point) => !inside(point % GRID_SIZE) || !inside(Math.floor(point / GRID_SIZE)))) {
        return 'Use a smaller size near the grid edge.';
    }
    const path = connectedPath(points);
    if (path.length === 1) {
        return;
    }
    const centre = 32 * GRID_SIZE + 32;
    const disc = computeStroke(Array(AREA).fill(0), { tool: 'Brush', points: [centre], size, round: true, ink: 1 });
    const offsets = disc.flatMap((mark, i) => mark ? [i - centre] : []);
    const depths = tool === 'Join' ? bridge(start, end) : () => start;
    for (const [i, point] of path.entries()) {
        const t = i / (path.length - 1);
        const width = edit.flare ? Math.max(1, Math.round(radius * Math.abs(2 * t - 1))) : radius;
        const source = tool === 'Join' && t > .5 ? last : first;
        for (const layer of depths(t, Math.max(0, i - 1) / (path.length - 1))) {
            const ink = cells[source + AREA * layer] || cells[first + AREA * start[0]];
            const middle = point + layer * AREA;
            if (original[middle] !== cells[middle]) {
                return 'Show the hidden part or draw around it.';
            }
            for (const offset of offsets) {
                if (edit.flare) {
                    const dy = Math.round(offset / GRID_SIZE);
                    if (Math.hypot(offset - dy * GRID_SIZE, dy) > width + .5) {
                        continue;
                    }
                }
                next[middle + offset] ||= ink;
            }
        }
    }
}
