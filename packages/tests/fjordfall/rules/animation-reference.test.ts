import { expect, it } from 'vitest';

import type { ObjectPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import type { ObjectRule } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { toRuleSentence } from '../../../../apps/fjordfall/src/rules/rule-sentence.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('bay');
const sketch = { ...world.sketch, grid: world.sketch.grid.map((_, index) => Number(index === 0)) };
const fin: ObjectPart = {
    id: 'f'.repeat(64),
    name: 'Fin',
    blocks: [0],
    pivot: 0,
    axis: 'x',
    travel: 1,
    locked: false,
    hidden: false,
    light: '#ffee00',
    ability: 'Manual',
    clip: {
        name: 'Wave',
        duration: 1,
        speed: 1,
        loop: true,
        reverse: false,
        repeat: 1,
        keys: [{ time: 0, translation: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }]
    }
};
const rule: ObjectRule = {
    id: 'swim',
    trigger: 'Interact',
    actions: [
        { kind: 'Start animation', target: 'self', name: fin.id },
        { kind: 'Stop animation', target: 'bridge', name: fin.id }
    ]
};
const fish = { ...createObject(world, 'fish', { x: 0, z: 8 }), sketch, name: 'Trout', parts: [fin], rules: [rule] };
const bridge = { ...createObject(world, 'bridge', { x: 0, z: 5 }), sketch, name: 'Bridge', parts: [{ ...fin, name: 'Gate' }] };
const objects = [fish, bridge];

it('accepts full-length animation part IDs without widening text names', () => {
    expect(validateWorld({ ...world, objects })).toEqual([]);
    const textRule: ObjectRule = { ...rule, actions: [{ kind: 'Give item', target: 'self', name: fin.id }] };
    expect(validateWorld({ ...world, objects: [{ ...fish, rules: [textRule] }] })).not.toEqual([]);
});

it('names the referenced part on each target even when both have the same part ID', () => {
    expect(toRuleSentence(rule, fish, objects)).toBe('When I interact, start Fin on Trout, then stop Gate on Bridge.');
});
