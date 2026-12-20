import { expect, it } from 'vitest';

import { travelParts } from '../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { drawingGift } from '../../../../apps/fjordfall/src/library/drawing-gift.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { stripedFin } from '../../../../apps/fjordfall/src/scene/creations/striped-fin.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile } from '../../../../apps/fjordfall/src/world/world-file.ts';

const base = createObject(createWorld('private'), 'private-object', { x: -5, z: 6 });

async function unwrap(source: WorldObject) {
    const before = structuredClone(source);
    const gift = drawingGift(source);
    expect(source).toEqual(before);
    const json = JSON.stringify(gift);
    expect(json).not.toContain('private');
    const parsed = await readWorldFile(new File([json], 'gift.json'));
    expect(parsed.left).toBeUndefined();
    expect(parsed.right).toEqual(gift);
    expect(gift.sketch).toEqual(createSketch());
    expect(gift.name).toBe('A gift');
    expect(gift.objects).toHaveLength(1);
    return gift.objects[0];
}

it('round trips a full-size painted model with mounted face, fin and wings but no source links', async () => {
    const sketch = extrude(Array(64).fill('4'.repeat(64)), 16);
    const source: WorldObject = {
        ...base,
        name: 'private-title',
        group: 'private-group',
        libraryVersion: 'private-version',
        rules: [{ id: 'private-rule', trigger: 'Interact', actions: [{ kind: 'Open', target: 'private-target' }] }],
        camera: { block: 0, yaw: 0, pitch: 0 },
        cargo: 'Push',
        sketch: {
            ...sketch,
            faceInks: { 0: 3 },
            faceFinishes: { 0: { effect: 'Lights', properties: { transparency: 0, gloss: 40, reflection: 0 } } }
        },
        surface: 'Smooth',
        forward: 1,
        material: 'Rubber',
        paintProperties: { 4: { style: 'Plush' } },
        surfaceEffects: { 3: 'Lights' },
        faceDesign: { version: 1, style: 'Pair', personality: 'Shy', face: 0, flip: false, tint: 0 },
        swimDesign: { version: 1, heading: 'Left', fin: { ...stripedFin, face: 0, flip: true, tint: 123 } },
        travelDesign: { version: 1, ...travelParts }
    };
    const gift = await unwrap(source);
    expect(gift).toMatchObject({
        name: 'Gift',
        rules: [],
        sketch: source.sketch,
        surface: source.surface,
        forward: source.forward,
        material: source.material,
        paintProperties: source.paintProperties,
        surfaceEffects: source.surfaceEffects,
        faceDesign: source.faceDesign,
        swimDesign: source.swimDesign,
        travelDesign: source.travelDesign
    });
    expect(gift.camera).toBeUndefined();
    expect(gift.cargo).toBeUndefined();
    expect(gift.sketch.grid).not.toBe(source.sketch.grid);
});

it('does not carry unrecognised asset identifiers into a gift', async () => {
    const privatePart = { asset: 'private-custom', revision: 'private-revision', tint: 0 };
    const gift = await unwrap({
        ...base,
        sketch: { ...createSketch(), depth: 1, overrides: { 0: 2 } },
        travelDesign: { version: 1, wheels: privatePart, wings: travelParts.wings },
        swimDesign: { version: 1, heading: 'Left', fin: { ...privatePart, face: 0, flip: false } }
    });
    expect(gift.travelDesign?.wings).toEqual(travelParts.wings);
});

it('removes hidden supports and their attached decorations, paint and overrides beyond the model depth', async () => {
    const sketch = extrude(['42'], 1);
    const block = sketch.grid.indexOf(4);
    const part = createPart({ id: 'private', name: 'private', blocks: [block], light: base.light });
    const gift = await unwrap({
        ...base,
        sketch: { ...sketch, overrides: { 8000: 6 }, faceInks: { [block * 6]: 8, [(block + 1) * 6 + 1]: 7 } },
        parts: [{ ...part, hidden: true }],
        swimDesign: { version: 1, heading: 'Left', fin: { ...stripedFin, face: block * 6, flip: false, tint: 1 } },
        paintProperties: { 4: { style: 'Fur' } }
    });
    expect(computeVolume(gift.sketch).count).toBe(1);
    expect(gift.sketch.grid).not.toContain(4);
    expect(gift.sketch.overrides[8000]).toBeUndefined();
    expect(gift.sketch.faceInks).toEqual({ [(block + 1) * 6 + 1]: 7 });
    expect(gift.swimDesign).toBeUndefined();
    expect(gift.paintProperties).toBeUndefined();
    expect(gift.parts).toBeUndefined();
});

it('exports only the baked model when a source carries private drawing layers', async () => {
    const sketch = composeDrawing([
        { ...drawingLayer('private-a', 1), grid: extrude(['4'], 1).grid, visible: false },
        { ...drawingLayer('private-b', 2), grid: extrude(['7'], 1).grid }
    ]);
    const gift = await unwrap({ ...base, sketch });
    expect(computeVolume(gift.sketch).cells).not.toContain(4);
    expect(computeVolume(gift.sketch).cells).toContain(7);
});
