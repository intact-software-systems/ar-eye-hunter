import { AREA, GRID_SIZE } from '../extrusion.ts';
import { neighbours } from '../outline-regions.ts';
import { pinchSilhouette } from './pinch-silhouette.ts';
import { connectedLine } from './silhouette-path.ts';
import type { Silhouette, SilhouetteEdit } from './silhouette.ts';

function* contacts(point: number, cells: Uint8Array) {
    const sides = neighbours(point);
    const horizontal = sides.slice(0, 2).filter((side) => side >= 0);
    const vertical = sides.slice(2).filter((side) => side >= 0);
    const corners = horizontal.flatMap((x) => vertical.map((y) => ({ x, y, other: x + y - point })));
    for (let offset = 0; offset < cells.length; offset += AREA) {
        if (!cells[offset + point]) {
            continue;
        }
        for (const other of sides) {
            if (other >= 0 && cells[offset + other]) {
                yield { other, offset };
            }
        }
        // A one-pixel diagonal has no face-connected route around this corner.
        for (const { x, y, other } of corners) {
            if (cells[offset + other] && !cells[offset + x] && !cells[offset + y]) {
                yield { other, offset };
            }
        }
    }
}

function bend(depthMasks: Uint16Array, cells: Uint8Array, { points, size }: SilhouetteEdit) {
    const tip = points[0], end = points[points.length - 1];
    if (!depthMasks[tip]) {
        return 'Start on the tip you want to bend.';
    }
    const dx = end % GRID_SIZE - tip % GRID_SIZE;
    const dy = Math.floor(end / GRID_SIZE) - Math.floor(tip / GRID_SIZE);
    const distance = new Map([[tip, 0]]);
    const moved = new Map<number, number>();
    // Distance follows the material, leaving nearby detached shapes fixed.
    for (const [point, d] of distance) {
        const weight = (1 - d / size) ** 2;
        const x = point % GRID_SIZE + Math.round(dx * weight);
        const y = Math.floor(point / GRID_SIZE) + Math.round(dy * weight);
        if (x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) {
            return 'Bend a little less near the grid edge.';
        }
        const target = x + y * GRID_SIZE;
        if (target === point) {
            continue;
        }
        moved.set(point, target);
        for (const { other } of contacts(point, cells)) {
            if (!distance.has(other) && d + 1 < size) {
                distance.set(other, d + 1);
            }
        }
    }
    return moved;
}

export function warpSilhouette({ edit, cells, next }: Silhouette) {
    // Each projected column retains one bit per layer, up to MAX_DEPTH (16).
    const depthMasks = new Uint16Array(AREA);
    cells.forEach((ink, block) => {
        if (ink) {
            depthMasks[block % AREA] |= 1 << Math.floor(block / AREA);
        }
    });
    const moved = edit.tool === 'Bend' ? bend(depthMasks, cells, edit) : pinchSilhouette(depthMasks, edit);
    if (typeof moved === 'string') {
        return moved;
    }
    for (const from of moved.keys()) {
        for (let block = from; block < cells.length; block += AREA) {
            next[block] = 0;
        }
    }
    for (const [from, to] of moved) {
        for (let z = 0; z < cells.length; z += AREA) {
            next[z + to] ||= cells[z + from];
        }
    }
    // Reconnect each pair of original neighbours only at their shared depths.
    for (const [from, to] of moved) {
        for (const { other, offset } of contacts(from, cells)) {
            if (other < from && moved.has(other)) {
                continue;
            }
            const end = moved.get(other) ?? other;
            for (const pixel of connectedLine(to, end)) {
                next[offset + pixel] ||= cells[offset + from];
            }
        }
    }
}
