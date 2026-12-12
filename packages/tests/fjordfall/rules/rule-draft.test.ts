import { expect, it } from 'vitest';

import {
    computeRuleCandidate,
    createRuleDraft,
    toRuleSentence
} from '../../../../apps/fjordfall/src/rules/rule-draft.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('fjord');
const source = { ...createObject(world, 'car', { x: 0, z: 8 }), name: 'Trout' };
const target = { ...createObject(world, 'gate', { x: 0, z: 5 }), name: 'Bridge Gate' };
const objects = [source, target];

it('keeps a blank or unfinished action out of a candidate, then describes the chosen target by name', () => {
    const blank = createRuleDraft('horn');
    expect(computeRuleCandidate(blank, source, objects).item).toBeUndefined();
    const draft = { ...blank, when: { trigger: 'Honk input' } as const };
    expect(computeRuleCandidate(draft, source, objects).item).toBeUndefined();
    const complete = { ...draft, actions: [{ kind: 'Open', target: 'gate' } as const] };
    const candidate = computeRuleCandidate(complete, source, objects).item;
    expect(candidate?.rules).toHaveLength(1);
    expect(toRuleSentence(candidate!.rules[0], source, objects)).toBe('When I honk, open Bridge Gate.');
    expect(computeRuleCandidate(complete, source, [source]).item).toBeUndefined();
    expect(source.rules).toEqual([]);
});

it('edits one rule by ID, preserving its position and rejecting conflicting actions', () => {
    const car: WorldObject = {
        ...source,
        rules: [
            { id: 'other', trigger: 'Interact', actions: [{ kind: 'Drive', target: 'self' }] },
            { id: 'edit', trigger: 'Timer', seconds: 8, actions: [{ kind: 'Play sound', sound: 'Bell', target: 'self' }] }
        ]
    };
    const draft = createRuleDraft(car.rules[1]);
    const changed = computeRuleCandidate({ ...draft, when: { trigger: 'Interact' } }, car, [car]);
    expect(changed.item?.rules).toEqual([car.rules[0], { id: 'edit', trigger: 'Interact', actions: car.rules[1].actions }]);
    expect(computeRuleCandidate({ ...draft, actions: [{ kind: 'Drive', target: 'self' }] }, car, [car]).issue).toContain('Interact');
    expect(car.rules[1].trigger).toBe('Timer');
});
