import { expect, it } from 'vitest';

import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { effectTargets } from '../../../../apps/fjordfall/src/materials/surface-editor.tsx';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const layer = drawingLayer('base', 1);
const locked = { ...layer, locked: true, depth: 2, grid: layer.grid.map((_, i) => i < 2 ? 3 : 0) };
const top = { ...drawingLayer('top', 2), depth: 1, grid: layer.grid.map((_, i) => i === 1 ? 5 : 0) };
const source = composeDrawing([locked, top]);
const draft = createObject({ ...createWorld('bay'), sketch: source }, 'fish', { x: 0, z: 7 });

it('protects the lower layer and its painted faces while leaving the overlapping top layer editable', () => {
    const sketch = { ...draft.sketch, faceInks: { 10: 2, 24587: 6 } };
    const targets = effectTargets({ ...draft, sketch }, source);
    const protection = new Map(targets.map(({ ink, protectedBy }) => [ink, protectedBy]));
    expect(protection.get(3)).toBe('Layer 1');
    expect(protection.get(2)).toBe('Layer 1');
    expect(protection.get(5)).toBe('');
    expect(protection.get(6)).toBe('');
});

it('refuses colour changes when sculpting makes locked layer ownership ambiguous', () => {
    const sketch = { ...draft.sketch, overrides: { ...draft.sketch.overrides, 0: 0 } };
    const targets = effectTargets({ ...draft, sketch }, source);
    expect(targets.find((target) => target.ink === 3)?.protectedBy).toBe('Layer 1');
});
