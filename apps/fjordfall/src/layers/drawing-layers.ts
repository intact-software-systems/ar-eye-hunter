import { jsonEquals } from '@shared/repository/state-utils.ts';

import { computeStroke, type Stroke } from '../drawing/board/stroke.ts';
import { AREA, createSketch, MAX_DEPTH, type Sketch } from '../drawing/extrusion.ts';

export const directions = ['Front', 'Back', 'Centre'] as const;
export const layerLimit = 8;
export interface DrawingLayer {
    readonly id: string;
    readonly name: string;
    readonly grid: readonly number[];
    readonly depth: number;
    readonly direction: typeof directions[number];
    readonly offset: number;
    readonly locked: boolean;
    readonly visible: boolean;
}
export interface Drawing extends Sketch {
    readonly layers?: readonly DrawingLayer[];
}
export function drawingLayer(id: string, number: number): DrawingLayer {
    return {
        id,
        name: 'Layer ' + number,
        grid: Array(AREA).fill(0),
        depth: 6,
        direction: 'Front',
        offset: 0,
        locked: false,
        visible: true
    };
}

export function layerStart(layer: DrawingLayer, depth: number) {
    return layer.direction === 'Centre'
        ? Math.floor((depth - layer.depth) / 2) + layer.offset
        : layer.direction === 'Back'
        ? layer.offset
        : depth - layer.depth - layer.offset;
}
export function layerSpan(layer: DrawingLayer) {
    return layer.depth + (layer.direction === 'Centre' ? 2 * Math.abs(layer.offset) : layer.offset);
}
export function offsetLimit(depth: number, direction: DrawingLayer['direction']) {
    return direction === 'Centre' ? Math.floor((MAX_DEPTH - depth) / 2) : MAX_DEPTH - depth;
}
interface DrawingComposition {
    readonly owners: readonly (DrawingLayer | undefined)[];
    readonly drawing: Drawing;
}
export function composeDrawing(layers: readonly DrawingLayer[]): Drawing;
export function composeDrawing(layers: readonly DrawingLayer[], include: 'owners'): DrawingComposition;
export function composeDrawing(layers: readonly DrawingLayer[], include?: 'owners'): Drawing | DrawingComposition {
    const depth = Math.max(1, ...layers.filter((layer) => layer.visible && layer.grid.some(Boolean)).map(layerSpan));
    const cells = new Uint8Array(depth * AREA);
    const owners = include === 'owners' ? new Array<DrawingLayer | undefined>(cells.length) : undefined;
    const grid = Array<number>(AREA).fill(0);
    for (const layer of layers) {
        if (!layer.visible) {
            continue;
        }
        const start = layerStart(layer, depth);
        layer.grid.forEach((ink, i) => {
            if (!ink) {
                return;
            }
            grid[i] = ink;
            for (let z = start; z < start + layer.depth; z++) {
                cells[z * AREA + i] = ink;
                if (owners) {
                    owners[z * AREA + i] = layer;
                }
            }
        });
    }
    const overrides: Record<number, number> = {};
    cells.forEach((ink, i) => {
        if (ink !== grid[i % AREA]) {
            overrides[i] = ink;
        }
    });
    const drawing = { ...createSketch(), grid, depth, overrides, layers };
    return owners ? { drawing, owners } : drawing;
}
export function bakedSketch(drawing: Drawing): Sketch {
    if (!drawing.layers) {
        return drawing;
    }
    const { grid, palette, depth, overrides } = drawing;
    return { grid, palette, depth, overrides };
}
export function validDrawing(drawing: Drawing) {
    const { layers } = drawing;
    if (!layers) {
        return true;
    }
    if (new Set(layers.map((l) => l.id)).size !== layers.length) {
        return false;
    }
    if (layers.some((l) => layerSpan(l) > MAX_DEPTH || (l.direction !== 'Centre' && l.offset < 0))) {
        return false;
    }
    return jsonEquals(drawing, composeDrawing(layers));
}
export function drawOnLayer(drawing: Drawing, id: string, stroke: Stroke): Drawing {
    const { layers } = drawing;
    if (!layers) {
        return { ...drawing, grid: computeStroke(drawing.grid, stroke) };
    }
    const current = layers.find((l) => l.id === id);
    if (!current?.visible || current.locked) {
        return drawing;
    }
    const grid = computeStroke(current.grid, stroke);
    return composeDrawing(layers.map((l) => l === current ? { ...l, grid } : l));
}
