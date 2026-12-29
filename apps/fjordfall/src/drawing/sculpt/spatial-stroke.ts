import type { Drawing } from '../../layers/drawing-layers.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import {
    adjacentCell,
    AREA,
    MAX_DEPTH
} from '../extrusion.ts';
import { connectedLine } from './connected-line.ts';
import { createSpaceDrawing } from './space-guide.ts';
import { applySpaceStroke } from './space-stroke.ts';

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
