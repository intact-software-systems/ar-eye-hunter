import { MAX_DEPTH } from '../drawing/extrusion.ts';
import type { DrawingLayer } from './drawing-layers.ts';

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
