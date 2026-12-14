import { validFacePaint } from '../materials/face-paint.ts';
import { AREA, computeVolume, GRID_SIZE, type Sketch } from './extrusion.ts';
import { roundSketch } from './round-sketch.ts';

export function shapePresets(sketch: Sketch) {
    const edits = Object.entries(sketch.overrides);
    const block = { ...sketch, overrides: {} };
    const choices: { name: string; sketch: Sketch; active: boolean; }[] = [{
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
        add('Hollow', hollowSketch(block));
    }
    // Only exact preset matches can be replaced. This also protects edits hidden beyond the current depth.
    return choices.some((choice) => choice.active) ? choices : [];
}

function surrounded(grid: readonly number[], index: number, radius: number) {
    const x = index % GRID_SIZE;
    return x >= radius && x + radius < GRID_SIZE && grid[index - radius] && grid[index + radius] &&
        grid[index - radius * GRID_SIZE] && grid[index + radius * GRID_SIZE];
}

function hollowSketch(sketch: Sketch) {
    const overrides: Record<number, number> = {};
    for (let i = 0; i < AREA; i++) {
        if (!sketch.grid[i] || !surrounded(sketch.grid, i, 1)) {
            continue;
        }
        for (let z = 1; z < sketch.depth - 1; z++) {
            overrides[i + z * AREA] = 0;
        }
    }
    return { ...sketch, overrides };
}

function puffySketch(sketch: Sketch) {
    const overrides: Record<number, number> = {};
    const { grid, depth } = sketch;
    const rim = Math.floor((depth - 1) / 2);
    for (let i = 0; i < AREA; i++) {
        if (!grid[i]) {
            continue;
        }
        // Keep a narrow seam at the outline and grow twice as fast as Round towards the centre.
        let trim = rim;
        for (let radius = 1; trim > 0 && surrounded(grid, i, radius); radius++) {
            trim -= 2;
        }
        for (let z = 0; z < trim; z++) {
            overrides[i + z * AREA] = 0;
            overrides[i + (depth - z - 1) * AREA] = 0;
        }
    }
    return { ...sketch, overrides };
}
