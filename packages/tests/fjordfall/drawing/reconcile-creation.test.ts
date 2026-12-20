import { expect, it } from 'vitest';

import { AREA, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { reconcileCreation } from '../../../../apps/fjordfall/src/drawing/revision/reconcile-creation.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import type { ObjectPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('coast');
const sketch = { ...world.sketch, grid: world.sketch.grid.map((_, i) => Number(i < 3)), depth: 4 };
const part: ObjectPart = {
    id: 'wheel',
    name: 'Wheel',
    blocks: [AREA],
    locked: false,
    hidden: false,
    pivot: AREA,
    axis: 'z',
    travel: 2,
    light: '#ffd400',
    ability: 'Automatic',
    clip: createClip('Spin', 'z', 2)
};
const car = { ...createObject(world, 'car', { x: 0, z: 0 }), sketch, parts: [part] };

it.each(['hidden', 'locked'] as const)('rejects a cut through a %s animated part', (lock) => {
    const before = { ...car, parts: [{ ...part, [lock]: true }] };
    const edit = reconcileCreation(before, 2);
    expect(edit.blocked).toContain('Wheel');
    expect(edit.details.join(' ')).toContain('Wheel');
});

it('names a removed animation and its rule while retaining unrelated actions', () => {
    const ring = { id: 'ring', trigger: 'Interact', actions: [{ kind: 'Play sound', target: 'self', sound: 'Bell' }] } as const;
    const animate = { id: 'turn', trigger: 'Interact', actions: [{ kind: 'Start animation', target: 'car', name: 'wheel' }] } as const;
    const edit = reconcileCreation({ ...car, rules: [ring, animate] }, 2);
    expect(edit.after.parts).toBeUndefined();
    expect(edit.after.rules).toEqual([ring]);
    expect(edit.details.join(' ')).toMatch(/animation/i);
    expect(edit.details.join(' ')).toMatch(/rule/i);
    expect(edit.destructive).toBe(true);
});

it('keeps separate exterior paint marks in one slice and reports conflicting paint', () => {
    const marked = { ...sketch, overrides: { 0: 3, 1: 7, [3 * AREA + 1]: 9, [3 * AREA + 2]: 6 } };
    const edit = reconcileCreation({ ...car, sketch: marked }, 1);
    expect(edit.after.sketch.overrides).toEqual({ 0: 3, 1: 9, 2: 6 });
    expect(edit.details.join(' ')).toMatch(/edit/i);
    expect(edit.destructive).toBe(true);
});

it('preserves the remaining action when its rule loses an animation and its preceding wait', () => {
    const ring = { kind: 'Play sound', target: 'self', sound: 'Bell' } as const;
    const rule = {
        id: 'turn',
        trigger: 'Interact',
        actions: [
            ring,
            { kind: 'Wait', target: 'self', seconds: 1 },
            { kind: 'Start animation', target: 'self', name: 'wheel' }
        ]
    } as const;
    const edit = reconcileCreation({ ...car, rules: [rule] }, 2);
    expect(edit.after.rules).toEqual([{ ...rule, actions: [ring] }]);
    expect(edit.details.join(' ')).toMatch(/action/i);
});

it('keeps solid exterior detail when a carved face and a solid face fold together', () => {
    const carved = { ...sketch, overrides: { 0: 0, 1: 4, [3 * AREA + 1]: 0, [3 * AREA + 2]: 0 } };
    const edit = reconcileCreation({ ...car, sketch: carved }, 1);
    expect([...computeVolume(edit.after.sketch).cells.slice(0, 3)]).toEqual([1, 4, 1]);
    expect(edit.destructive).toBe(true);
});

it('reindexes paused rules and missing actions after removing a local animated part', () => {
    const spin = { kind: 'Start animation', target: 'self', name: 'wheel' } as const;
    const turn = { id: 'turn', trigger: 'Interact', actions: [spin] } as const;
    const paused = { id: 'open', trigger: 'Interact', actions: [spin, { kind: 'Open', target: 'self' }] } as const;
    const edit = reconcileCreation({ ...car, rules: [turn], disabledRules: [{ rule: paused, missing: [1], position: 1 }] }, 2);
    expect(edit.after.disabledRules).toEqual([{ rule: { ...paused, actions: [paused.actions[1]] }, missing: [0], position: 0 }]);
});

it('reports the affected part and never assigns a flattened block to two parts', () => {
    const back = { ...part, blocks: [0], pivot: 0 };
    const front = { ...part, id: 'axle', name: 'Axle', blocks: [3 * AREA], pivot: 3 * AREA, locked: true };
    const edit = reconcileCreation({ ...car, parts: [back, front] }, 1);
    expect(edit.blocked).toContain('Axle');
    expect(edit.after.parts).toEqual([back]);
    expect(edit.destructive).toBe(true);
});

it('moves the pivot onto a surviving block and retains its animation', () => {
    const edit = reconcileCreation({ ...car, parts: [{ ...part, blocks: [AREA, 3 * AREA] }] }, 2);
    expect(edit.after.parts).toEqual([{ ...part, blocks: [AREA], pivot: AREA }]);
    expect(edit.destructive).toBe(true);
});

it('retains one-layer paint on both new surfaces while growing the drawing', () => {
    const marked = { ...sketch, depth: 1, overrides: { 1: 3 } };
    const edit = reconcileCreation({ ...car, sketch: marked, parts: undefined }, 3);
    const cells = computeVolume(edit.after.sketch).cells;
    expect([cells[1], cells[2 * AREA + 1]]).toEqual([3, 3]);
});

it('redraws changed columns and preserves edits outside the erased silhouette', () => {
    const marked = { ...sketch, overrides: { 0: 4, 1: 5, 3: 8 } };
    const redraw = { ...sketch, grid: sketch.grid.map((n, i) => i === 0 ? 0 : n) };
    const edit = reconcileCreation({ ...car, sketch: marked }, redraw);
    expect(edit.after.sketch.overrides).toEqual({ 1: 5, 3: 8 });
    expect(edit.after.parts).toBeUndefined();
    expect(edit.after.sketch.depth).toBe(4);
});
