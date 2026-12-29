import type { WorldObject } from '../../../world/fjord-world.ts';
import { GRID_SIZE, resolveFaceInk } from '../../extrusion.ts';
import { connectedLine } from '../connected-line.ts';
import { applySpaceStroke } from './apply-space-stroke.ts';
import type { SpaceGuide } from './space-guide.ts';

export type Section = 'Line' | 'Ribbon' | 'Taper';

export function computeSpaceStroke(
    guide: SpaceGuide,
    points: readonly number[],
    section: Section = 'Line'
): WorldObject | string {
    const { volume, blocks, anchor } = guide;
    if (!points.length || points.some((point) => !Number.isInteger(point) || point < 0 || point >= blocks.length)) {
        return 'Stay inside the depth guide.';
    }
    const stroke = section === 'Line' ? path(guide, points) : sweep(guide, points, section);
    if (typeof stroke === 'string') {
        return stroke;
    }
    // The start point picker always shows the drawing's +Z face.
    return applySpaceStroke(guide, stroke, resolveFaceInk(volume, blocks[anchor], 5));
}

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
            return 'Too wide at the edge. Try Line or Move start point.';
        }
        for (let offset = -radius; offset <= radius; offset++) {
            blocks.push(block + offset * stride);
        }
    }
    return blocks;
}
