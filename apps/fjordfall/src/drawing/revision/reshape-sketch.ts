import { bakedSketch, type Drawing } from '../../layers/drawing-layers.ts';
import { AREA, computeVolume, type Sketch } from '../extrusion.ts';
import { movedBlock, reshape } from './reshape.ts';

export function reshapeSketch(before: Sketch, change: number | Drawing, source?: Drawing) {
    if (typeof change !== 'number' && (change.layers || source?.layers)) {
        return redrawLayers(before, change, source ?? before);
    }
    return reshape(before, change);
}
function redrawLayers(before: Sketch, change: Drawing, source: Drawing) {
    // A front attachment can extend beyond the last drawing layer. Repaint only
    // the layer span unless the player explicitly changes that span.
    if (
        before.depth > source.depth && change.depth === source.depth &&
        Object.entries(before.overrides).some(([block, ink]) =>
            ink && Number(block) >= source.depth * AREA && Number(block) < before.depth * AREA
        )
    ) {
        change = padLayers(change, before.depth);
        source = padLayers(source, before.depth);
    }
    const baseline = source.depth === before.depth ? source : reshape(source, before.depth).sketch;
    const original = computeVolume(baseline).cells;
    const edited = computeVolume(before).cells;
    const next = computeVolume(change).cells;
    const overrides = { ...change.overrides };
    const move = (block: number) => movedBlock(block, before.depth, change.depth);
    let lost = 0;
    for (let i = 0; i < edited.length; i++) {
        const previous = original[i] ?? 0;
        if (previous === edited[i]) {
            continue;
        }
        const target = move(i);
        if (target < 0 || (next[target] !== previous && next[target] !== edited[i])) {
            lost++;
            continue;
        }
        if (next[target] !== edited[i]) {
            overrides[target] = edited[i];
        }
    }
    for (const key of Object.keys(before.overrides)) {
        if (Number(key) >= edited.length) {
            lost++;
        }
    }
    return { sketch: { ...bakedSketch(change), overrides }, move, lost };
}
function padLayers(drawing: Drawing, depth: number): Sketch {
    const overrides = { ...drawing.overrides };
    for (let i = drawing.depth * AREA; i < depth * AREA; i++) {
        if (drawing.grid[i % AREA]) {
            overrides[i] = 0;
        }
    }
    return { ...bakedSketch(drawing), depth, overrides };
}
