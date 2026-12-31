import type { WorldObject } from '../../../world/fjord-world.ts';
import { adjacentCell, AREA, MAX_DEPTH } from '../../extrusion.ts';
import { applyShape } from '../apply-shape.ts';
import type { SpaceDrawing } from './space-guide.ts';

export function applySpaceStroke(drawing: SpaceDrawing, stroke: Iterable<number>, ink: number): WorldObject | string {
    const { item, volume, protectedBlock } = drawing;
    const next = new Uint8Array(AREA * MAX_DEPTH);
    next.set(volume.cells);
    let depth = item.sketch.depth;
    let added = 0;
    for (const block of stroke) {
        if (next[block]) {
            const issue = protectedBlock(block);
            if (issue) {
                return issue;
            }
            continue;
        }
        for (let face = 0; face < 6; face++) {
            const neighbour = adjacentCell(block, face);
            const issue = volume.cells[neighbour] && protectedBlock(neighbour);
            if (issue) {
                return issue;
            }
        }
        added++;
        next[block] = ink;
        depth = Math.max(depth, Math.floor(block / AREA) + 1);
    }
    if (!added) {
        return 'Draw into empty space. Try starting at an edge.';
    }
    const result = applyShape(drawing, next.subarray(0, depth * AREA));
    return result.error || result.item;
}
