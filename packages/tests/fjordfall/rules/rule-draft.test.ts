import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { blockLabels } from '../../../../apps/fjordfall/src/rules/block-labels.ts';
import { actions } from '../../../../apps/fjordfall/src/rules/rule-actions.ts';
import { computeRuleCandidate, copyRuleDraft, createRuleDraft } from '../../../../apps/fjordfall/src/rules/rule-draft.ts';
import { toRuleSentence } from '../../../../apps/fjordfall/src/rules/rule-sentence.ts';
import { variableNames } from '../../../../apps/fjordfall/src/rules/variable-names.ts';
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

it('offers only usable actions when no part has animation', () => {
    expect(actions).toContain('Play sound');
    expect(actions).not.toContain('Start animation');
    expect(actions).not.toContain('Stop animation');
});

it('requires the selected teleporter to have a destination that still exists', () => {
    const draft = createRuleDraft({ id: 'travel', trigger: 'Interact', actions: [{ kind: 'Teleport', target: 'gate' }] });
    expect(computeRuleCandidate(draft, source, objects).issue).toContain('destination');
    const portal: WorldObject = { ...target, abilities: { ...defaults, enabled: ['Teleport'], destination: 'car' } };
    expect(computeRuleCandidate(draft, source, [source, portal]).item?.rules).toHaveLength(1);
    const self = createRuleDraft({ id: 'travel', trigger: 'Interact', actions: [{ kind: 'Teleport', target: 'self' }] });
    expect(computeRuleCandidate(self, portal, [portal]).item).toBeUndefined();
    expect(computeRuleCandidate(self, portal, [source, portal]).item?.rules).toHaveLength(1);
});

it('copies a conditional sequence onto another creation without silently linking to the old world targets', () => {
    const original = {
        id: 'original',
        trigger: 'Timer',
        seconds: 4,
        condition: { kind: 'Count at least', amount: 3 },
        actions: [
            { kind: 'Light up', target: 'self' },
            { kind: 'Wait', seconds: 2, target: 'self' },
            { kind: 'Flash lights', target: source.id },
            { kind: 'Open', target: target.id }
        ]
    } as const;
    const copy = copyRuleDraft({ source, rule: original, id: 'new' });
    expect(copy.id).toBe('new');
    expect(copy.when).toEqual({ trigger: 'Timer', seconds: 4 });
    expect(copy.condition).toEqual(original.condition);
    expect(copy.actions.map((action) => action?.target)).toEqual(['self', 'self', 'self', '']);
    expect(computeRuleCandidate(copy, target, objects).issue).toContain('Choose a target for action 4');
    const linked = { ...copy, actions: copy.actions.toSpliced(3, 1, { kind: 'Open' as const, target: source.id }) };
    const result = computeRuleCandidate(linked, target, objects);
    expect(result.item?.rules[0]).toMatchObject({ ...original, id: 'new', actions: linked.actions });
    expect(original.actions[3].target).toBe(target.id);
});

it('requires an explicit animated part for a copied rule and validates the chosen target before preview', () => {
    const rule = { id: 'wave', trigger: 'Interact', actions: [{ kind: 'Start animation', target: 'self', name: 'tail' }] } as const;
    const copy = copyRuleDraft({ rule, source, id: 'nod' });
    expect(copy.actions[0]).toEqual({ ...rule.actions[0], name: '' });
    expect(computeRuleCandidate(copy, target, objects).issue).toContain('Choose an animated part');
    expect(computeRuleCandidate({ ...copy, actions: rule.actions }, target, objects).item).toBeUndefined();
});

it('explains an incomplete visual sequence without leaking NaN or losing the target', () => {
    const draft = {
        ...createRuleDraft('blocks'),
        when: { trigger: 'Proximity', radius: NaN },
        condition: { kind: 'Has item', name: '' },
        actions: [{ kind: 'Wait', seconds: 2, target: 'self' }, { kind: 'Open', target: 'gate' }, undefined]
    } as const;
    expect(blockLabels(draft, source, objects)).toEqual([
        'When · Choose a distance',
        'If · Has item',
        'Then 1 · wait 2 s',
        'Then 2 · open Bridge Gate',
        'Then 3 · Choose an action'
    ]);
});

it('describes a named variable on the right creation in both rule views', () => {
    const rule = {
        id: 'lock',
        trigger: 'Touch begins',
        condition: { kind: 'Variable at least', name: 'Keys', amount: 2 },
        actions: [{ kind: 'Add to variable', target: target.id, name: 'Power', amount: 3 }]
    } as const;
    const draft = createRuleDraft(rule);
    expect(toRuleSentence(rule, source, objects)).toBe('When I touch this creation, if Keys on Trout is at least 2, add 3 to Power on Bridge Gate.');
    expect(blockLabels(draft, source, objects)).toContain('Then 1 · add 3 to Power on Bridge Gate');
    const action = { ...rule.actions[0], name: '   ' };
    expect(computeRuleCandidate({ ...draft, actions: [action] }, source, objects).item).toBeUndefined();
});

it('suggests variable names on the checked creation, including writes from other creations', () => {
    const author = {
        ...source,
        rules: [{
            id: 'write',
            trigger: 'Interact',
            actions: [
                { kind: 'Set variable', target: target.id, name: 'Power', amount: 2 },
                { kind: 'Set variable', target: 'self', name: 'Private', amount: 5 },
                { kind: 'Set state', target: target.id, name: 'Busy' }
            ]
        }]
    } as const;
    const reader = {
        ...target,
        rules: [{
            id: 'check',
            trigger: 'Interact',
            condition: { kind: 'Variable equals', name: 'Charge', amount: 0 },
            actions: [{ kind: 'Add to variable', target: 'self', name: 'Power', amount: 3 }]
        }]
    } as const;
    expect(variableNames(reader, [author, reader])).toEqual(['Charge', 'Power']);
    expect(variableNames(author, [author, reader])).toEqual(['Private']);
});
