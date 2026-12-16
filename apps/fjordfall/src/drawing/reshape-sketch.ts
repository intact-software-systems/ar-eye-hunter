import { bakedSketch, type Drawing } from '../layers/drawing-layers.ts';
import { AREA, computeVolume, type Sketch } from './extrusion.ts';

export function reshapeSketch(before: Sketch, change: number | Drawing, source?: Drawing) {
    if (typeof change !== 'number' && (change.layers || source?.layers)) {
        return redrawLayers(before, change, source ?? before);
    }
    return reshape(before, change);
}
// Keep both ends fixed. An odd spare slice belongs to the illustrated (+Z) face.
function movedBlock(block: number, from: number, to: number) {
    const layer = Math.floor(block / AREA);
    const kept = Math.min(from, to);
    if (layer >= from || layer < Math.floor(kept / 2) || (to === 1 && layer === 0)) {
        return block;
    }
    if (layer >= from - Math.ceil(kept / 2)) {
        return block + (to - from) * AREA;
    }
    return -1;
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
function reshape(before: Sketch, change: number | Drawing) {
    const depth = typeof change === 'number' ? change : before.depth;
    const grid = typeof change === 'number' ? before.grid : change.grid;
    const overrides: Record<number, number> = {};
    const move = (block: number) => movedBlock(block, before.depth, depth);
    let lost = 0;
    for (const [key, ink] of Object.entries(before.overrides)) {
        const index = Number(key);
        const column = index % AREA;
        const target = move(index);
        if (target < 0 || (before.grid[column] && !grid[column])) {
            lost++;
            continue;
        }
        if (depth === 1 && before.depth > 1 && target < AREA && !ink) {
            const opposite = index === column ? (before.depth - 1) * AREA + column : column;
            if (before.overrides[opposite] ?? before.grid[column]) {
                lost++;
                continue;
            }
        }
        if (target in overrides && overrides[target] !== ink) {
            lost++;
            // Hidden edits from older saves cannot displace the visible face on expansion.
            if (index >= before.depth * AREA) {
                continue;
            }
        }
        overrides[target] = ink;
        if (before.depth === 1 && depth > 1 && index < AREA) {
            overrides[index] = ink;
        }
    }
    const sketch = { ...before, depth, grid, overrides };
    return { sketch, move, lost };
}
