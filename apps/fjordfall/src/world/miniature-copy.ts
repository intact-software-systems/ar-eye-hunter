import { computeSize, computeVolume, createSketch, GRID_SIZE } from '../drawing/extrusion.ts';
import { visibleSurface } from '../drawing/sculpt/block-stroke.ts';
import { bakedSketch } from '../layers/drawing-layers.ts';
import { moveFacePaint } from '../materials/face-paint.ts';
import { sampleDrawing } from '../parts/assembly/invention.ts';
import { joinPaint } from '../parts/assembly/join-paint.ts';
import type { WorldObject } from './fjord-world.ts';

function miniature(base: WorldObject, source: WorldObject) {
    const volume = computeVolume(source.sketch);
    const width = volume.maxX - volume.minX + 1;
    const height = volume.maxRow - volume.minRow + 1;
    const span = Math.max(width, height);
    // At minimum object scale, 24 blocks fit across the phone view from spawn.
    if (span > 24) {
        const divisor = span > 48 ? 4 : 2;
        const margin = (length: number) => Math.floor((GRID_SIZE - Math.ceil(length / divisor)) / 2);
        return joinPaint(
            { base, donor: source },
            sampleDrawing(source, divisor),
            margin(width) + margin(height) * GRID_SIZE
        );
    }
    return visibleArtwork(source, volume);
}

export function visibleArtwork(source: WorldObject, volume = computeVolume(source.sketch)) {
    const sketch = bakedSketch(source.sketch);
    const { cells } = visibleSurface(volume, source.parts ?? []);
    if (cells === volume.cells && !Object.keys(sketch.overrides).length) {
        return sketch;
    }
    // Miniatures can be shared. Rebuild only visible blocks so resetting an
    // override or increasing depth cannot recover hidden artwork.
    const overrides: Record<number, number> = {};
    cells.forEach((ink, block) => {
        if (ink) {
            overrides[block] = ink;
        }
    });
    return moveFacePaint({ ...sketch, grid: createSketch().grid, overrides }, cells, (i) => i);
}

export function miniatureCopy(base: WorldObject, source: WorldObject) {
    const sketch = miniature(base, source);
    const { width, height, depth } = computeSize(computeVolume(sketch));
    const scale = Math.min(2, Math.max(.5, 1.05 / Math.max(width, height, depth)));
    return { item: { ...base, sketch: structuredClone(sketch), scale }, width: width * scale, depth: depth * scale };
}
