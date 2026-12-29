import type { Drawing } from '../../layers/drawing-layers.ts';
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
import { createSpaceDrawing, type SpaceDrawing, type SpaceGuide } from './space-guide.ts';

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

function applySpaceStroke(drawing: SpaceDrawing, stroke: Iterable<number>, ink: number): WorldObject | string {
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

export interface SpatialStroke {
    readonly item: WorldObject;
    readonly source: Drawing | undefined;
    readonly points: readonly number[];
    readonly tool: 'Pencil' | 'Brush';
    readonly ink: number;
}

const capacity = AREA * MAX_DEPTH;

export function drawSpatialStroke({ item, source, points, tool, ink }: SpatialStroke): WorldObject | string {
    if (!Number.isInteger(ink) || ink < 1 || ink > item.sketch.palette.length) {
        return 'Pick a colour first.';
    }
    const stroke = spatialFootprint(points, tool);
    if (!stroke.size) {
        return points.length > capacity ? 'Try a shorter stroke.' : 'Start inside the drawing area.';
    }
    return applySpaceStroke(createSpaceDrawing(item, source), stroke, ink);
}

export function spatialFootprint(points: readonly number[], tool: SpatialStroke['tool']): ReadonlySet<number> {
    const blocks = new Set<number>();
    if (points.length > capacity || (tool !== 'Pencil' && tool !== 'Brush')) {
        return blocks;
    }
    for (const point of points) {
        if (!Number.isInteger(point) || point < 0 || point >= capacity) {
            return blocks;
        }
    }
    let previous = points[0];
    for (const point of points) {
        // A retraced diagonal must cross the same faces in both directions.
        for (const block of connectedLine(Math.min(previous, point), Math.max(previous, point))) {
            blocks.add(block);
            if (tool === 'Brush') {
                widenBrush(blocks, block);
            }
        }
        previous = point;
    }
    return blocks;
}

function widenBrush(blocks: Set<number>, block: number) {
    for (let face = 0; face < 6; face++) {
        const neighbour = adjacentCell(block, face);
        if (neighbour >= 0 && neighbour < capacity) {
            blocks.add(neighbour);
        }
    }
}
