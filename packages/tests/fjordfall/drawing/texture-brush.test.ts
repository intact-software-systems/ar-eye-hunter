import { expect, it } from 'vitest';

import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { projectBlocks } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import { brushTexture } from '../../../../apps/fjordfall/src/materials/patterns/texture-brush.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const layer = drawingLayer('body', 1);
const stripe = { ...layer, depth: 3, grid: layer.grid.map((_, i) => i < 3 ? i + 1 : 0) };
const source = composeDrawing([stripe]);
const item = { ...createObject({ ...createWorld('striped'), sketch: source }, 'kitten', { x: 0, z: 0 }), forward: 0 };
const tap = { style: 'Fur', direction: 'Right', points: [0] } as const;

it('keeps stripes, facial details and existing sheen under a brush dragged across different inks', () => {
    const finish = { effect: 'Lights', properties: { gloss: 50, transparency: 25, reflection: 10 } } as const;
    const sketch = { ...source, faceInks: { 10: 8 }, faceFinishes: { 10: finish } };
    const cat = { ...item, sketch };
    const result = brushTexture(cat, projectBlocks(cat).Front, { ...tap, direction: 'Up', points: [0, 2] });
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.sketch.grid).toEqual(sketch.grid);
    expect(result.sketch.faceInks).toEqual(sketch.faceInks);
    expect(Object.keys(result.sketch.faceFinishes!)).toEqual(['4', '10', '16']);
    expect(result.sketch.faceFinishes![10]).toEqual({
        ...finish,
        properties: { ...finish.properties, grain: 'Left', style: 'Fur' }
    });
    const down = brushTexture(result, projectBlocks(result).Front, { ...tap, direction: 'Down', points: [1] });
    if (typeof down === 'string') {
        throw Error(down);
    }
    expect(down.sketch.faceFinishes![10].properties).toEqual({ ...finish.properties, style: 'Fur' });
});

it.each(
    [
        [0, 'Front', 'Left'],
        [0, 'Back', 'Right'],
        [0, 'Right', 'Right'],
        [0, 'Left', 'Left'],
        [0, 'Top', 'Left'],
        [1, 'Top', 'Up'],
        [2, 'Bottom', 'Right'],
        [3, 'Bottom', undefined]
    ] as const
)('records a rightward tap in object space for heading %i on %s', (forward, side, grain) => {
    const model = { ...item, forward };
    const result = brushTexture(model, projectBlocks(model)[side], tap);
    if (typeof result === 'string') {
        throw Error(result);
    }
    const [face] = Object.values(result.sketch.faceFinishes!);
    expect(face.properties.grain).toBe(grain);
});

it('protects locked drawing layers from texture strokes', () => {
    const locked = composeDrawing([{ ...stripe, locked: true }]);
    expect(brushTexture(item, projectBlocks(item).Front, { ...tap, source: locked })).toMatch(/unlock/i);
});
