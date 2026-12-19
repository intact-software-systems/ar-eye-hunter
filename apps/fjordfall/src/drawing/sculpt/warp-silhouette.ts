import { adjacentCell, AREA, GRID_SIZE } from '../extrusion.ts';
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

// Compress each connected run toward its opposite edge. Stop at holes.
function squash(depthMasks: Uint16Array, { points }: SilhouetteEdit) {
    const tip = points[0], end = points[points.length - 1];
    const dx = end % GRID_SIZE - tip % GRID_SIZE;
    const dy = Math.floor(end / GRID_SIZE) - Math.floor(tip / GRID_SIZE);
    const horizontal = Math.abs(dx) > Math.abs(dy);
    const side = horizontal ? dx > 0 ? 1 : 0 : dy > 0 ? 3 : 2;
    const amount = Math.abs(horizontal ? dx : dy);
    const moved = new Map<number, number>();
    for (let offset = -5; offset <= 5; offset++) {
        const first = tip + offset * (horizontal ? GRID_SIZE : 1);
        if (!depthMasks[first] || !horizontal && Math.floor(first / GRID_SIZE) !== Math.floor(tip / GRID_SIZE)) {
            continue;
        }
        let connected = true;
        const across = Math.sign(offset) * (horizontal ? GRID_SIZE : 1);
        for (let i = first; i !== tip; i -= across) {
            if (!(depthMasks[i] & depthMasks[i - across])) {
                connected = false;
                break;
            }
        }
        if (!connected) {
            continue;
        }
        const run = [first];
        let here = first;
        while (true) {
            const next = adjacentCell(here, side);
            if (next < 0 || !(depthMasks[next] & depthMasks[here])) {
                break;
            }
            run.push(next);
            here = next;
        }
        const shift = Math.min(run.length - 2, amount * (1 - Math.abs(offset) / 6));
        if (shift < .5) {
            continue;
        }
        for (const [i, point] of run.entries()) {
            const target = run[i + Math.round(shift * (1 - i / (run.length - 1)))];
            if (point !== target) {
                moved.set(point, target);
            }
        }
    }
    return moved.size ? moved : 'Drag an edge toward the body.';
}

function bend(depthMasks: Uint16Array, cells: Uint8Array, { points, size, tool }: SilhouetteEdit) {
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
        // Bow the middle of a curl perpendicular to the drag. Both endpoints stay exact.
        const arc = tool === 'Curl' ? Math.sin(Math.PI * d / size) * .7 : 0;
        const x = point % GRID_SIZE + Math.round(dx * weight - dy * arc);
        const y = Math.floor(point / GRID_SIZE) + Math.round(dy * weight + dx * arc);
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
    const moved = edit.tool === 'Pinch'
        ? pinchSilhouette(depthMasks, edit)
        : edit.tool === 'Squash'
        ? squash(depthMasks, edit)
        : bend(depthMasks, cells, edit);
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
    // Compression closes gaps within a run. Reconnecting across rows would paint over holes.
    if (edit.tool === 'Squash') {
        return;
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
