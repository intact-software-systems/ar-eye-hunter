import type { WorldObject } from '../../../world/fjord-world.ts';
import { isExposedFace } from '../../block-mount.ts';
import {
    adjacentCell,
    AREA,
    computeVolume,
    MAX_DEPTH,
    resolveFaceInk,
    type Volume
} from '../../extrusion.ts';
import type { GeometricForm } from '../../forms/geometric-forms.ts';
import { padBack } from '../apply-sculpt.ts';
import { shiftAttachments } from '../block-stroke.ts';
import { connectedLine } from '../connected-line.ts';
import { applySpaceStroke } from './apply-space-stroke.ts';
import { computePull } from './compute-pull.ts';
import { computeSolidPull } from './compute-solid-pull.ts';
import type { SpaceDrawing } from './space-guide.ts';

export const pullShapes = [
    'Curl',
    'Cube',
    'Ball',
    'Cylinder'
] as const satisfies readonly ('Curl' | GeometricForm['name'])[];
export type PullShape = typeof pullShapes[number];

interface SpatialPath {
    readonly item: WorldObject;
    readonly backRoom?: number;
    readonly points: readonly number[];
}

export type SpatialStroke =
    & SpatialPath
    & ({ readonly tool: 'Pencil' | 'Brush'; readonly ink: number; } | {
        readonly tool: 'Pull';
        readonly shape: PullShape;
        readonly address: number;
    });

const capacity = AREA * MAX_DEPTH;

export function drawSpatialStroke(
    path: SpatialStroke,
    protectedBlock: SpaceDrawing['protectedBlock']
): WorldObject | string {
    const { item, points, backRoom = 0 } = path;
    const volume = computeVolume(item.sketch);
    const ink = resolveSpatialInk(path, volume);
    if (ink === undefined) {
        return 'Pull from a painted surface.';
    }
    if (!Number.isInteger(ink) || ink < 1 || ink > item.sketch.palette.length) {
        return 'Pick a colour first.';
    }
    if (path.tool === 'Pull') {
        const issue = protectedBlock(Math.floor(path.address / 6));
        if (issue) {
            return issue;
        }
    }
    const stroke = computeSpatialBlocks(path, volume);
    if (typeof stroke === 'string') {
        return stroke;
    }
    if (!stroke.size) {
        return points.length > capacity ? 'Try a shorter stroke.' : 'Start inside the drawing area.';
    }
    if (backRoom) {
        if (backRoom !== MAX_DEPTH - item.sketch.depth) {
            return 'Check the available depth and try again.';
        }
        return drawBehind({ item, volume, protectedBlock }, stroke, ink);
    }
    return applySpaceStroke({ item, volume, protectedBlock }, stroke, ink);
}

export function resolveSpatialInk(path: SpatialStroke, volume: Volume) {
    if (path.tool !== 'Pull') {
        return path.ink;
    }
    const block = Math.floor(path.address / 6);
    if (path.points[0] === block + (path.backRoom ?? 0) * AREA && isExposedFace(path.address, volume.cells)) {
        return resolveFaceInk(volume, block, path.address % 6);
    }
}

function drawBehind({ item, volume, protectedBlock }: SpaceDrawing, stroke: ReadonlySet<number>, ink: number) {
    // Preview coordinates use all spare depth. Keep only the rows actually reached by the stroke.
    let unused = MAX_DEPTH - item.sketch.depth;
    for (const block of stroke) {
        unused = Math.min(unused, Math.floor(block / AREA));
    }
    const before = MAX_DEPTH - item.sketch.depth - unused;
    const sketch = before ? padBack(item.sketch, volume, before) : item.sketch;
    if (typeof sketch === 'string') {
        return sketch;
    }
    const shifted = {
        item: before ? shiftAttachments(item, sketch, before * AREA) : item,
        volume: before ? computeVolume(sketch) : volume,
        protectedBlock: (block: number) => protectedBlock(block - before * AREA)
    };
    return applySpaceStroke(shifted, Array.from(stroke, (block) => block - unused * AREA), ink);
}

export function computeSpatialBlocks(path: SpatialStroke, volume: Volume) {
    const { points, tool, backRoom = 0 } = path;
    if (tool === 'Pull' && path.shape !== 'Curl') {
        if (
            points.length > capacity ||
            points.some((point) => !Number.isInteger(point) || point < 0 || point >= capacity)
        ) {
            return 'Stay inside the drawing area.';
        }
        return computeSolidPull({ shape: path.shape, start: points[0], end: points.at(-1)!, backRoom }, volume);
    }
    return spatialFootprint(points, tool);
}

export function spatialFootprint(points: readonly number[], tool: SpatialStroke['tool']): ReadonlySet<number> {
    const blocks = new Set<number>();
    if (points.length > capacity || (tool !== 'Pencil' && tool !== 'Brush' && tool !== 'Pull')) {
        return blocks;
    }
    for (const point of points) {
        if (!Number.isInteger(point) || point < 0 || point >= capacity) {
            return blocks;
        }
    }
    if (tool === 'Pull') {
        return computePull(points);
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
