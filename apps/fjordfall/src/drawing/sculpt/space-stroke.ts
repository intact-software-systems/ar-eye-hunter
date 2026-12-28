import type { WorldObject } from '../../world/fjord-world.ts';
import {
    adjacentCell,
    AREA,
    GRID_SIZE,
    MAX_DEPTH,
    resolveFaceInk
} from '../extrusion.ts';
import { applyShape } from './apply-shape.ts';
import { connectedLine } from './connected-line.ts';
import type { SpaceGuide } from './space-guide.ts';

function* path(guide: SpaceGuide, points: readonly number[]) {
    // connectedLine crosses one face at a time on the drawing grid.
    const pixel = (i: number) => i % guide.width + Math.floor(i / guide.width) * GRID_SIZE;
    let from = pixel(guide.anchor);
    for (const point of points) {
        const to = pixel(point);
        for (const step of connectedLine(from, to)) {
            yield guide.blocks[step % GRID_SIZE + Math.floor(step / GRID_SIZE) * guide.width];
        }
        from = to;
    }
}

export type Section = 'Line' | 'Ribbon' | 'Taper';

function sweep(guide: SpaceGuide, points: readonly number[], section: Section) {
    const spine = new Set<number>();
    let previous = guide.blocks[guide.anchor];
    spine.add(previous);
    for (const block of path(guide, points)) {
        if (previous === block) {
            continue;
        }
        if (spine.has(block)) {
            return 'The path crosses itself. Draw a wider bend.';
        }
        spine.add(block);
        previous = block;
    }
    const blocks: number[] = [];
    const stride = guide.axis === 'Up' ? 1 : GRID_SIZE;
    let index = 0;
    for (const block of spine) {
        if (index++ === 0) {
            continue;
        }
        const radius = section === 'Ribbon' ? 1 : Math.round(2 * (spine.size - index) / Math.max(1, spine.size - 2));
        const coordinate = Math.floor(block / stride) % GRID_SIZE;
        if (coordinate < radius || coordinate + radius >= GRID_SIZE) {
            return 'Too wide at the edge. Try Line or change anchor.';
        }
        for (let offset = -radius; offset <= radius; offset++) {
            blocks.push(block + offset * stride);
        }
    }
    return blocks;
}

export function computeSpaceStroke(
    guide: SpaceGuide,
    points: readonly number[],
    section: Section = 'Line'
): WorldObject | string {
    const { item, volume, blocks, anchor, protectedBlock } = guide;
    if (!points.length || points.some((point) => !Number.isInteger(point) || point < 0 || point >= blocks.length)) {
        return 'Stay inside the depth guide.';
    }
    const next = new Uint8Array(AREA * MAX_DEPTH);
    next.set(volume.cells);
    // The anchor picker always shows the drawing's +Z face.
    const ink = resolveFaceInk(volume, blocks[anchor], 5);
    let depth = item.sketch.depth;
    let added = 0;
    const stroke = section === 'Line' ? path(guide, points) : sweep(guide, points, section);
    if (typeof stroke === 'string') {
        return stroke;
    }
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
        return 'Draw into empty space. Try an edge or reduce Depth first.';
    }
    const result = applyShape(guide, next.subarray(0, depth * AREA));
    return result.error || result.item;
}
