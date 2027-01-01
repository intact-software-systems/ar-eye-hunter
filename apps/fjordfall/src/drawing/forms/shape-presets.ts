import type { DrawingLayer } from '../../layers/drawing-layers.ts';
import { validFacePaint } from '../../materials/face-paint.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE,
    type Sketch
} from '../extrusion.ts';
import { computeDrawnProfile, largestBody } from './compute-drawn-profile.ts';
import { roundSketch } from './round-sketch.ts';

interface ShapePreset {
    readonly name: string;
    readonly sketch: Sketch;
    readonly active: boolean;
}

export function toTrimmedSketch(base: Sketch, cells: Uint8Array): Sketch {
    let overrides: Record<number, number> | undefined;
    for (let i = 0; i < cells.length; i++) {
        if (!cells[i] && (base.overrides[i] ?? base.grid[i % AREA])) {
            overrides ??= { ...base.overrides };
            overrides[i] = 0;
        }
    }
    return overrides ? { ...base, overrides } : base;
}

export function shapePresets(sketch: Sketch) {
    const edits = Object.entries(sketch.overrides);
    const block = { ...sketch, overrides: {} };
    const choices: ShapePreset[] = [{
        name: 'Block',
        sketch: block,
        active: !edits.length
    }];
    function add(name: string, model: Sketch) {
        if ((model.faceInks || model.faceFinishes) && !validFacePaint(model, computeVolume(model).cells)) {
            return;
        }
        const offsets = Object.keys(model.overrides);
        const count = offsets.length;
        if (
            choices.some(({ sketch }) =>
                count === Object.keys(sketch.overrides).length &&
                offsets.every((key) => sketch.overrides[Number(key)] === 0)
            )
        ) {
            return;
        }
        const active = edits.length === count && edits.every(([key, ink]) => model.overrides[Number(key)] === ink);
        choices.push({ name, sketch: model, active });
    }
    if (sketch.depth >= 5) {
        add('Bevel', roundSketch(block, true));
    }
    if (sketch.depth >= 3) {
        add('Round', roundSketch(block));
        add('Puffy', puffySketch(block));
        add('Hollow', toTrimmedSketch(block, computeHollowCells(computeVolume(block).cells, undefined)));
        const profile = computeDrawnProfile(block, largestBody(block.grid), block.depth);
        if (profile) {
            add('Drawn', profile);
        }
    }
    // Only exact preset matches can be replaced. This also protects edits hidden beyond the current depth.
    return choices.some((choice) => choice.active) ? choices : [];
}

function surrounded(grid: readonly number[], index: number, radius: number) {
    const x = index % GRID_SIZE;
    return x >= radius && x + radius < GRID_SIZE && grid[index - radius] && grid[index + radius] &&
        grid[index - radius * GRID_SIZE] && grid[index + radius * GRID_SIZE];
}

export function computeHollowCells(cells: Uint8Array, owners: readonly (DrawingLayer | undefined)[] | undefined) {
    const hollow = cells.slice();
    const offsets = [-1, 1, -GRID_SIZE, GRID_SIZE, -AREA, AREA];
    for (let i = AREA; i < cells.length - AREA; i++) {
        if (!cells[i] || i % GRID_SIZE === 0 || i % GRID_SIZE === GRID_SIZE - 1) {
            continue;
        }
        const row = i % AREA;
        if (row < GRID_SIZE || row >= AREA - GRID_SIZE) {
            continue;
        }
        // An interface between two authored layers remains a wall, even inside a solid body.
        if (offsets.every((step) => cells[i + step] && (!owners || owners[i] === owners[i + step]))) {
            hollow[i] = 0;
        }
    }
    return hollow;
}

export function computePuffyTrim(grid: readonly number[], pixel: number, depth: number) {
    // Keep a narrow seam at the outline and grow twice as fast as Round towards the centre.
    let trim = Math.floor((depth - 1) / 2);
    for (let radius = 1; trim > 0 && surrounded(grid, pixel, radius); radius++) {
        trim -= 2;
    }
    return Math.max(0, trim);
}

function puffySketch(sketch: Sketch) {
    const overrides: Record<number, number> = {};
    const { grid, depth } = sketch;
    for (let i = 0; i < AREA; i++) {
        if (!grid[i]) {
            continue;
        }
        const trim = computePuffyTrim(grid, i, depth);
        for (let z = 0; z < trim; z++) {
            overrides[i + z * AREA] = 0;
            overrides[i + (depth - z - 1) * AREA] = 0;
        }
    }
    return { ...sketch, overrides };
}
