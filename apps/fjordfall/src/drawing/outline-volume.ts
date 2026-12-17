import {
    bakedSketch,
    composeDrawing,
    type Drawing,
    type DrawingLayer
} from '../layers/drawing-layers.ts';
import {
    AREA,
    MAX_DEPTH,
    type Sketch
} from './extrusion.ts';
import { neighbours, type OutlineRegion } from './outline-regions.ts';
import { computeRoundSections } from './round-sections.ts';

export interface OutlineChoice {
    readonly profile: 'Blocky' | 'Solid' | 'Soft';
    readonly open: readonly number[];
    readonly ink: number;
    readonly depth?: number;
}

interface FilledOutline {
    readonly drawing: Drawing;
    readonly owners: readonly (DrawingLayer | undefined)[] | undefined;
}

interface LayerSpan {
    readonly start: number;
    readonly end: number;
}

export function resolveFillInk(drawing: Drawing): number {
    const used = new Set(drawing.grid.filter(Boolean).map((ink) => drawing.palette[ink - 1].colour));
    let bestInk = 1;
    let bestContrast = -1;
    for (const [index, paint] of drawing.palette.entries()) {
        let contrast = Infinity;
        for (const colour of used) {
            contrast = Math.min(contrast, colourDistance(colour, paint.colour));
        }
        if (contrast > bestContrast) {
            bestInk = index + 1;
            bestContrast = contrast;
        }
    }
    return bestInk;
}

export function computeRoundDepth(grid: readonly number[]) {
    const { diameter } = computeRoundSections(grid);
    return Math.max(1, Math.min(MAX_DEPTH, Math.round(diameter)));
}

export function isOutlineDepth(depth: number) {
    return Number.isInteger(depth) && depth > 0 && depth <= MAX_DEPTH;
}

export function computeOutlineVolume(
    drawing: Drawing,
    regions: readonly OutlineRegion[],
    choice: OutlineChoice
): Sketch {
    if (choice.profile === 'Blocky') {
        return bakedSketch(drawing);
    }
    const open = new Set(choice.open);
    const filled = regions.filter((region) => !open.has(region.id));
    const { drawing: solid, owners } = fillRegions(drawing, filled, choice.ink);
    if (choice.profile === 'Solid') {
        return bakedSketch(solid);
    }

    const depth = choice.depth ?? solid.depth;
    return computeSoftVolume(!owners && isOutlineDepth(depth) ? { ...solid, depth } : solid, owners);
}

function computeSoftVolume(solid: Drawing, owners: FilledOutline['owners']): Sketch {
    const { widths, diameter } = computeRoundSections(solid.grid);
    const overrides = { ...solid.overrides };
    const full = { start: 0, end: solid.depth - 1 };
    for (let pixel = 0; pixel < AREA; pixel++) {
        if (!solid.grid[pixel]) {
            continue;
        }
        // Keep overlapping colours in place, including a one-block eye on a body.
        const spans = owners ? computeSpans(owners, pixel, full) : [full];
        if (spans.length !== 1) {
            continue;
        }
        const [span] = spans;
        const trim = computeTrim(widths[pixel], diameter, span.end - span.start + 1);
        if (trim <= 0) {
            continue;
        }
        // Both columns keep the same midpoint of each overlap, even if both are trimmed.
        const contacts = owners
            ? neighbours(pixel).flatMap((next) => computeSpans(owners, next, span))
                .map(({ start, end }) => Math.floor((start + end) / 2))
            : [];
        const first = Math.min(span.start + trim, ...contacts);
        const last = Math.max(span.end - trim, ...contacts);
        for (let z = span.start; z < first; z++) {
            overrides[z * AREA + pixel] = 0;
        }
        for (let z = last + 1; z <= span.end; z++) {
            overrides[z * AREA + pixel] = 0;
        }
    }
    return { ...bakedSketch(solid), overrides };
}

function computeTrim(width: number, diameter: number, depth: number) {
    // Keep a central voxel (two at even depths). Round equal distances toward the fuller profile.
    const scaled = width * Math.min(1, depth / diameter);
    return Math.min(Math.floor((depth - 1) / 2), Math.ceil((depth - scaled - 1) / 2));
}

function computeSpans(owners: readonly (DrawingLayer | undefined)[], pixel: number, range: LayerSpan) {
    const spans: LayerSpan[] = [];
    if (pixel < 0) {
        return spans;
    }
    let start = range.start;
    while (start <= range.end) {
        const owner = owners[start * AREA + pixel];
        let end = start;
        while (end < range.end && owners[(end + 1) * AREA + pixel] === owner) {
            end++;
        }
        if (owner) {
            spans.push({ start, end });
        }
        start = end + 1;
    }
    return spans;
}

function colourDistance(a: string, b: string) {
    let distance = 0;
    for (const start of [1, 3, 5]) {
        distance += (parseInt(a.slice(start, start + 2), 16) - parseInt(b.slice(start, start + 2), 16)) ** 2;
    }
    return distance;
}

function fillRegions(drawing: Drawing, regions: readonly OutlineRegion[], ink: number): FilledOutline {
    if (!drawing.layers) {
        const grid = drawing.grid.slice();
        for (const region of regions) {
            for (const pixel of region.pixels) {
                grid[pixel] = ink;
            }
        }
        return { drawing: { ...drawing, grid }, owners: undefined };
    }
    const layers = drawing.layers.map((layer) => ({ ...layer, grid: layer.grid.slice() }));
    for (const region of regions) {
        const layer = layers[resolveBorderLayer(drawing.layers, region)];
        for (const pixel of region.pixels) {
            layer.grid[pixel] = ink;
        }
    }
    return composeDrawing(layers, 'owners');
}

function resolveBorderLayer(layers: readonly DrawingLayer[], region: OutlineRegion) {
    const border = new Set(region.pixels.flatMap(neighbours));
    let best = 0;
    let longest = 0;
    for (const [index, layer] of layers.entries()) {
        if (!layer.visible) {
            continue;
        }
        const touches = [...border].filter((pixel) => layer.grid[pixel]).length;
        if (touches > longest) {
            best = index;
            longest = touches;
        }
    }
    return best;
}
