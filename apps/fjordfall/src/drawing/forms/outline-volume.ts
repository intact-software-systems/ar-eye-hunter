import {
    bakedSketch,
    composeDrawing,
    type Drawing,
    type DrawingLayer
} from '../../layers/drawing-layers.ts';
import {
    AREA,
    MAX_DEPTH,
    type Sketch
} from '../extrusion.ts';
import { neighbours, type OutlineRegion } from '../outline-regions.ts';
import {
    computeRoundSections,
    type ColumnThickness
} from './round-sections.ts';

export interface OutlineChoice {
    readonly profile: 'Blocky' | 'Solid' | 'Soft' | 'Puffy' | 'Flat' | 'Tube' | 'Hollow';
    readonly open: readonly number[];
    readonly ink: number;
    readonly depth?: number;
    readonly thickness?: Readonly<Record<number, ColumnThickness>>;
}

export interface OutlineVolume {
    readonly blocky: Sketch;
    readonly solid: Sketch;
    readonly shape: Sketch;
    readonly owners: FilledOutline['owners'];
    readonly columns: readonly OutlineColumn[];
}

interface OutlineColumn {
    readonly pixel: number;
    readonly span: LayerSpan;
    readonly contactStart: number;
    readonly contactEnd: number;
    readonly width: number;
    readonly diameter: number;
    readonly thickness: ColumnThickness | undefined;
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

export function computeRoundDepth(source: readonly number[] | ReturnType<typeof computeRoundSections>) {
    const { diameter } = 'diameter' in source ? source : computeRoundSections(source);
    return Math.max(1, Math.min(MAX_DEPTH, Math.round(diameter)));
}

export function isOutlineDepth(depth: number) {
    return Number.isInteger(depth) && depth > 0 && depth <= MAX_DEPTH;
}

export function canAdjustOutlineDepth(drawing: Drawing): boolean {
    if (!drawing.layers) {
        return true;
    }
    const uniform = drawing.layers.every((layer) =>
        layer.visible && !layer.locked && layer.offset === 0 && layer.depth === drawing.depth
    );
    // A stacked pixel appears once in the composite and once per painted layer.
    const painted = drawing.layers.reduce((count, layer) => count + countMarks(layer.grid), 0);
    return uniform && !drawing.faceInks && !drawing.faceFinishes && !Object.keys(drawing.overrides).length &&
        painted === countMarks(drawing.grid);
}

function countMarks(grid: readonly number[]) {
    return grid.reduce((total, ink) => total + Number(Boolean(ink)), 0);
}

export function computeOutlineVolume(
    drawing: Drawing,
    regions: readonly OutlineRegion[],
    choice: OutlineChoice
): OutlineVolume {
    const open = new Set(choice.open);
    const filled = regions.filter((region) => !open.has(region.id));
    const { drawing: body, owners: originalOwners } = fillRegions(drawing, filled, choice.ink);
    const blocky = bakedSketch(drawing);
    const solid = filled.length ? bakedSketch(body) : blocky;
    const depth = choice.depth ?? solid.depth;
    const shape = depth !== solid.depth && isOutlineDepth(depth) && canAdjustOutlineDepth(drawing)
        ? { ...solid, depth }
        : solid;
    // Every column on an adjustable layered drawing has the same owner at every depth.
    const owners = originalOwners && shape !== solid
        ? Array.from({ length: AREA * depth }, (_, index) => originalOwners[index % AREA])
        : originalOwners;
    const columns = computeOutlineColumns(shape, owners, choice.thickness);
    return { blocky, solid, shape, owners, columns };
}

function computeOutlineColumns(
    solid: Sketch,
    owners: FilledOutline['owners'],
    thickness: OutlineChoice['thickness']
): OutlineColumn[] {
    const { widths, diameter } = computeRoundSections(solid.grid);
    const columns: OutlineColumn[] = [];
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
        if (span.start === span.end) {
            continue;
        }
        // Both columns keep the same midpoint of each overlap, even if both are trimmed.
        const contacts = owners
            ? neighbours(pixel).flatMap((next) => computeSpans(owners, next, span))
                .map(({ start, end }) => Math.floor((start + end) / 2))
            : [];
        columns.push({
            pixel,
            span,
            width: widths[pixel],
            diameter,
            thickness: thickness?.[pixel],
            contactStart: Math.min(...contacts),
            contactEnd: Math.max(...contacts)
        });
    }
    return columns;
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
