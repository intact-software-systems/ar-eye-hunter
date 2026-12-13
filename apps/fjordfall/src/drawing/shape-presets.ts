import type { Sketch } from './extrusion.ts';
import { roundSketch } from './round-sketch.ts';

export function shapePresets(sketch: Sketch) {
    const edits = Object.entries(sketch.overrides);
    const block = { ...sketch, overrides: {} };
    const choices = [{ name: 'Block', sketch: block, active: !edits.length }];
    function add(name: string, model: Sketch) {
        const count = Object.keys(model.overrides).length;
        if (count === Object.keys(choices[choices.length - 1].sketch.overrides).length) {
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
    }
    // Only exact preset matches can be replaced. This also protects edits hidden beyond the current depth.
    return choices.some((choice) => choice.active) ? choices : [];
}
