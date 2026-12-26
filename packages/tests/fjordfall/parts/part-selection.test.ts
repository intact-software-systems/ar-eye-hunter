import Ajv from 'ajv';
import { expect, it } from 'vitest';

import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import {
    computeCellSelection,
    computeColumnSelection,
    computeFaceSelection,
    computeSketchEdit,
    validateParts,
    type ObjectPart
} from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { partsSchema } from '../../../../apps/fjordfall/src/parts/parts-schema.ts';
import { reconcileTool } from '../../../../apps/fjordfall/src/parts/selection-draft.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const sketch = { ...createSketch(), grid: Array<number>(4096).fill(1), depth: 2, overrides: { 4097: 0 } };
const blade: ObjectPart = {
    id: 'wing',
    name: 'Wing',
    blocks: [2, 4098],
    pivot: 2,
    axis: 'x',
    travel: 2,
    light: '#abcdef',
    locked: false,
    hidden: false,
    ability: 'Manual'
};
const item = { ...createObject(createWorld('world'), 'plane', { x: 0, z: 5 }), sketch, parts: [blade] };
const tool = { shape: 'Brush' as const, object: 'plane', part: '', blocks: [], subtract: false, isolate: false };

it('selects filled rectangles through occupied layers and subtracts individual cells', () => {
    const blocks = computeColumnSelection(item, tool, { tool: 'Rectangle', points: [66, 0] });
    expect(blocks).toEqual([0, 1, 64, 65, 66, 4096, 4160, 4161, 4162]);
    expect(computeCellSelection(item, { ...tool, blocks, subtract: true }, 4161)).toEqual([0, 1, 64, 65, 66, 4096, 4160, 4162]);
    expect(computeCellSelection(item, tool, 4097)).toEqual([]);
    expect(computeCellSelection(item, tool, 2)).toEqual([]);
});

it('closes a lasso and includes its edge, then removes brush strokes across both layers', () => {
    const blocks = computeColumnSelection(item, tool, { tool: 'Lasso', points: [0, 4, 256] });
    expect(blocks).toEqual(expect.arrayContaining([0, 4, 65, 130, 256, 4161]));
    expect(blocks).not.toContain(131);
    expect(computeColumnSelection(item, { ...tool, blocks, subtract: true }, { tool: 'Brush', points: [65] })).not.toContain(4161);
});

it('keeps surviving indices through depth or sculpt changes and refuses painting locked or hidden cells', () => {
    expect(computeSketchEdit(item, { ...sketch, depth: 1 })?.parts?.[0].blocks).toEqual([2]);
    expect(computeSketchEdit(item, { ...sketch, overrides: { 2: 0 } })?.parts?.[0].blocks).toEqual([4098]);
    for (const part of [{ ...blade, locked: true }, { ...blade, hidden: true }]) {
        const protectedItem = { ...item, parts: [part] };
        expect(computeSketchEdit(protectedItem, { ...sketch, overrides: { 2: 4 } })).toBeUndefined();
        expect(computeSketchEdit(protectedItem, { ...sketch, depth: 1 })).toBeUndefined();
        expect(computeCellSelection(protectedItem, { ...tool, part: part.id, blocks: part.blocks, subtract: true }, 2)).toEqual(part.blocks);
    }
});

it('rejects overlapping membership, holes and unexpected nested records', () => {
    const accepts = new Ajv({ strict: true }).compile(partsSchema);
    expect(accepts([blade])).toBe(true);
    expect(accepts([{ ...blade, extra: 1 }])).toBe(false);
    expect(accepts([{ ...blade, blocks: [] }])).toBe(false);
    expect(validateParts(item)).toEqual([]);
    expect(validateParts({ ...item, parts: [blade, { ...blade, id: 'other' }] })).not.toEqual([]);
    expect(validateParts({ ...item, parts: [{ ...blade, blocks: [4097] }] })).not.toEqual([]);
});

it('selects only the touched face plane along each axis', () => {
    expect(computeFaceSelection(item, { ...tool, shape: 'Rectangle' }, [{ block: 0, face: 5 }, { block: 65, face: 5 }])).toEqual([0, 1, 64, 65]);
    expect(computeFaceSelection(item, { ...tool, shape: 'Rectangle' }, [{ block: 0, face: 0 }, { block: 4160, face: 0 }])).toEqual([0, 64, 4096, 4160]);
    expect(computeFaceSelection(item, { ...tool, shape: 'Brush' }, [{ block: 64, face: 3 }])).toEqual([64]);
});

it('rejects animation abilities without clips or with invalid key times', () => {
    expect(validateParts({ ...item, parts: [{ ...blade, ability: 'Automatic' }] })).not.toEqual([]);
    const clip = createClip('Pulse', 'x', 1);
    expect(validateParts({ ...item, parts: [{ ...blade, clip: { ...clip, keys: [clip.keys[1], clip.keys[0]] } }] })).not.toEqual([]);
});

it('reconciles numeric draft additions and removals with occupied, newly claimed and missing cells', () => {
    const next = { ...item, parts: [{ ...blade, blocks: [2, 3, 4098] }, { ...blade, id: 'tail', blocks: [5] }] };
    const current = { ...tool, part: 'wing', blocks: [4, 5, 4097, 4098] };
    expect(reconcileTool(next, item, current).blocks).toEqual([3, 4, 4098]);
    expect(reconcileTool(next, item, { ...current, part: '' }).blocks).toEqual([4]);
    expect(reconcileTool({ ...next, parts: [] }, item, current).blocks).toEqual([]);
});
