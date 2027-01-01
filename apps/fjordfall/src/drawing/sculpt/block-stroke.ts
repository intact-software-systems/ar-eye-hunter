import { moveFacePaint, paintFaces } from '../../materials/face-paint.ts';
import type { ObjectPart } from '../../parts/part-selection.ts';
import type { FacePoint } from '../../parts/selection-mask.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { remapMounts } from '../block-mount.ts';
import {
    AREA,
    computeVolume,
    type Sketch,
    type Volume
} from '../extrusion.ts';
import { columnEdits } from './column-edits.ts';
import { blockDestinations } from './reflected-blocks.ts';
import { sculptSurface } from './sculpt-surface.ts';
import { targets } from './stroke-targets.ts';
import { surfaceColumns } from './surface-columns.ts';
import {
    exposed,
    wrapFaces,
    type SculptPart
} from './surface-faces.ts';

export const shapes = [
    'Brush',
    'Wrap',
    'Line',
    'Rectangle',
    'Fill',
    'Push',
    'Pull',
    'Raise',
    'Puff',
    'Pinch',
    'Lower',
    'Carve',
    'Flatten',
    'Smooth'
] as const;
export const mirrorAxes = ['Off', 'Width', 'Height', 'Depth'] as const;
export interface Brush {
    readonly shape: typeof shapes[number];
    readonly strength: number;
    readonly size: number;
    readonly mirror: typeof mirrorAxes[number];
}
export interface BlockStroke extends Brush {
    readonly depthBudget?: number;
    readonly keepWall?: boolean;
    readonly lockedLayer?: (block: number) => boolean;
    readonly ink: number;
    readonly tool: 'Add' | 'Remove' | 'Paint';
    readonly hits: readonly FacePoint[];
}

export function allowsShape(tool: string, shape: Brush['shape']) {
    switch (shape) {
        case 'Wrap':
            return tool === 'Paint';
        case 'Raise':
        case 'Puff':
        case 'Pinch':
        case 'Pull':
            return tool === 'Add';
        case 'Lower':
        case 'Carve':
        case 'Push':
            return tool === 'Remove';
        case 'Smooth':
        case 'Flatten':
            return tool === 'Add' || tool === 'Remove';
        default:
            return true;
    }
}
export function remapPull(item: WorldObject, sketch: Sketch, stroke: BlockStroke): WorldObject {
    const growth = sketch.depth - item.sketch.depth;
    const shift = AREA * (stroke.mirror === 'Depth' ? growth / 2 : stroke.hits[0].face === 4 ? growth : 0);
    return shiftAttachments(item, sketch, shift);
}

export function shiftAttachments(item: WorldObject, sketch: Sketch, shift: number): WorldObject {
    const { parts, camera } = item;
    return {
        ...item,
        sketch,
        ...remapMounts(item, item, (block) => block + shift),
        ...(camera ? { camera: { ...camera, block: camera.block + shift } } : {}),
        ...(parts
            ? {
                parts: parts.map((part) => ({
                    ...part,
                    pivot: part.pivot + shift,
                    blocks: part.blocks.map((i) => i + shift)
                }))
            }
            : {})
    };
}

export function visibleSurface(volume: Volume, parts: readonly Pick<ObjectPart, 'hidden' | 'blocks'>[]) {
    const hidden = parts.flatMap((part) => part.hidden ? part.blocks : []);
    if (!hidden.length) {
        return volume;
    }
    const cells = volume.cells.slice();
    for (const block of hidden) {
        cells[block] = 0;
    }
    return { ...volume, cells };
}

export function sculptFootprint(
    stroke: BlockStroke,
    volume: Volume,
    parts: readonly SculptPart[] = []
): FacePoint[] {
    const visible = visibleSurface(volume, parts);
    if (stroke.shape === 'Wrap') {
        return wrapFaces(stroke, visible, parts);
    }
    const first = stroke.hits[0];
    if (!first || !exposed(first, visible)) {
        return [];
    }
    const columns = surfaceColumns(stroke, visible);
    if (!columns) {
        return [];
    }
    const faces = new Map<number, FacePoint>();
    for (const { start, outward } of columnEdits({ stroke, volume, visible, columns })) {
        faces.set(start * 6 + outward, { block: start, face: outward });
    }
    return [...faces.values()];
}

export function sculptStroke(
    sketch: Sketch,
    stroke: BlockStroke,
    parts: readonly SculptPart[] = []
): Sketch | string {
    const first = stroke.hits[0];
    if (!first) {
        return sketch;
    }
    const volume = computeVolume(sketch);
    const visible = visibleSurface(volume, parts);
    if (stroke.shape === 'Wrap') {
        const hits = wrapFaces(stroke, visible, parts);
        return paintFaces(sketch, volume.cells, { hits, ink: stroke.ink });
    }
    if (!exposed(first, visible)) {
        return sketch;
    }
    const columns = surfaceColumns(stroke, visible);
    if (columns) {
        return sculptSurface({ sketch, stroke, volume, visible, columns });
    }
    return editBlocks({ sketch, stroke, volume, visible });
}

interface BlockEdit {
    readonly sketch: Sketch;
    readonly stroke: BlockStroke;
    readonly volume: Volume;
    readonly visible: Volume;
}

function editBlocks({ sketch, stroke, volume, visible }: BlockEdit) {
    const { cells } = volume;
    const overrides = { ...sketch.overrides };
    const { tool } = stroke;
    let changed = false;
    for (const index of targets(stroke, visible)) {
        const destinations = blockDestinations(index, stroke, volume);
        if (typeof destinations === 'string') {
            return destinations;
        }
        for (const cell of destinations) {
            const value = tool === 'Remove' ? 0 : stroke.ink;
            if (cells[cell] === value || (tool === 'Add' ? cells[cell] !== 0 : !visible.cells[cell])) {
                continue;
            }
            overrides[cell] = value;
            changed = true;
        }
    }
    if (!changed) {
        return sketch;
    }
    const next = { ...sketch, overrides };
    const result = computeVolume(next);
    if (!result.count) {
        return 'Keep at least one block.';
    }
    return moveFacePaint(next, result.cells, (block) => block);
}
