import { adjacentCell, GRID_SIZE } from '../../extrusion.ts';
import type { SilhouetteEdit } from './silhouette.ts';

// Compress each connected run toward its opposite edge. Stop at holes.
export function squash(depthMasks: Uint16Array, { points }: SilhouetteEdit) {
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
