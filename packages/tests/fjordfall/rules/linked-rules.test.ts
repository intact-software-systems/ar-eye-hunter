import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { isVersion } from '../../../../apps/fjordfall/src/library/library-version.ts';
import { copyWorld } from '../../../../apps/fjordfall/src/library/placement/copy-world.ts';
import { externalReferences } from '../../../../apps/fjordfall/src/library/placement/external-references.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { reconnectRule, removeRule } from '../../../../apps/fjordfall/src/rules/linked-rules.ts';
import type { ObjectRule } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { computeRuleCandidate, createRuleDraft } from '../../../../apps/fjordfall/src/rules/rule-draft.ts';
import { duplicateCreations } from '../../../../apps/fjordfall/src/world/collection.ts';
import {
    createObject,
    createWorld,
    deleteObject,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('cove');
const button = { ...createObject(world, 'button', { x: 0, z: 8 }), sketch: createTrout() };
const box = { ...button, id: 'box', z: 0 };
const dock = { ...button, id: 'dock', z: -3 };
const trigger: ObjectRule = {
    id: 'trigger',
    trigger: 'Interact',
    actions: [{ kind: 'Set state', target: 'self', name: 'go' }, { kind: 'Open', target: box.id }]
};
const ring: ObjectRule = {
    id: 'ring',
    trigger: 'Interact',
    condition: { kind: 'State is', name: 'go' },
    actions: [{ kind: 'Play sound', target: 'self', sound: 'Bell' }]
};
const partial: WorldObject = {
    ...button,
    disabledRules: [{
        rule: { id: 'open', trigger: 'Interact', actions: [{ kind: 'Open', target: box.id }, { kind: 'Open', target: 'self' }] },
        missing: [1]
    }]
};

function paste(item: WorldObject) {
    return copyWorld({ ...world, objects: [item] }, new Map(), () => crypto.randomUUID()).right!.objects[0];
}

it('records the position of a parked rule through a save and repeat paste', async () => {
    const source = { ...button, rules: [trigger, ring] };
    const saved = { ...world, objects: [paste(source)] };
    const reloaded = (await readWorldFile(new File([JSON.stringify(saved)], 'world.json'))).right!;
    const copy = paste(reloaded.objects[0]);
    expect(copy.disabledRules?.[0]).toMatchObject({ position: 0, missing: [1] });
});

it('rings on the very first interaction after reconnecting two rules in reverse order', async () => {
    const other = { ...trigger, id: 'also', actions: [{ kind: 'Open', target: dock.id }] } as const;
    const pasted = paste({ ...button, rules: [trigger, other, ring] });
    const [first, second] = pasted.disabledRules!;
    const changed = reconnectRule(pasted, second.rule.id, { index: 0, target: dock.id });
    const saved = { ...world, objects: [changed, box, dock] };
    const reloaded = (await readWorldFile(new File([JSON.stringify(saved)], 'world.json'))).right!;
    const ready = reconnectRule(reloaded.objects[0], first.rule.id, { index: 1, target: box.id });
    const scene = { ...world, objects: [ready, box, dock] };
    expect(validateWorld(scene)).toEqual([]);
    expect(ready.disabledRules).toBeUndefined();
    expect(ready.rules[0].id).toBe(first.rule.id);
    expect(ready.rules[1].id).toBe(second.rule.id);
    const frame = new SoloPlay(scene).advance(1 / 60, { ...idleInput, interact: true });
    expect(frame.sounds).toEqual(['Bell']);
});

it('allows both links to be chosen again when a partially reconnected target disappears', () => {
    const updated = deleteObject({ ...world, objects: [partial, box, dock] }, box.id);
    const changed = reconnectRule(updated.objects[0], 'open', { index: 1, target: dock.id });
    expect(changed.disabledRules?.[0].missing).toEqual([0]);
    const ready = reconnectRule(changed, 'open', { index: 0, target: dock.id });
    expect(validateWorld({ ...world, objects: [ready, dock] })).toEqual([]);
    expect(ready.rules[0].actions.map((action) => action.target)).toEqual([dock.id, dock.id]);
});

it('preserves a resolved external action when duplicating a partially disabled rule in the same landscape', () => {
    const copy = duplicateCreations(world.id, [partial], () => crypto.randomUUID()).right!.objects[0];
    expect(copy.disabledRules?.[0].missing).toEqual([1]);
    expect(copy.disabledRules?.[0].rule.actions[0].target).toBe(box.id);
    expect(externalReferences({ ...world, objects: [partial] })).toEqual([box.id]);
});

it('returns a removed target to the picker without dropping other missing actions', () => {
    const updated = deleteObject({ ...world, objects: [partial, box, dock] }, box.id);
    expect(updated.objects[0].disabledRules?.[0].missing).toEqual([0, 1]);
    expect(externalReferences(updated)).toEqual([]);
    expect(validateWorld(updated)).toEqual([]);
});

it.each(['Start animation', 'Stop animation'] as const)('protects a reconnected %s clip before the rule is fully connected', (kind) => {
    const mast = {
        id: 'mast',
        name: 'Mast',
        axis: 'y',
        travel: 1,
        pivot: box.sketch.grid.findIndex(Boolean),
        blocks: [box.sketch.grid.findIndex(Boolean)],
        locked: false,
        hidden: false,
        light: '#ffffff',
        ability: 'Manual',
        clip: createClip('Spin', 'y', 2)
    } as const;
    const animated = { ...box, parts: [mast] };
    const rule: ObjectRule = {
        id: 'use',
        trigger: 'Interact',
        actions: [
            { kind, target: box.id, name: mast.id },
            { kind: 'Open', target: dock.id }
        ]
    };
    const pasted = paste({ ...button, rules: [rule] });
    const id = pasted.disabledRules![0].rule.id;
    expect(validateWorld({ ...world, objects: [pasted] })).toEqual([]);
    const changed = reconnectRule(pasted, id, { index: 0, target: box.id, name: mast.id });
    expect(validateWorld({ ...world, objects: [changed, animated, dock] })).toEqual([]);
    expect(validateWorld({ ...world, objects: [changed, box, dock] })).toContain('Choose an animated part.');
    const ready = reconnectRule(changed, id, { index: 1, target: dock.id });
    expect(validateWorld({ ...world, objects: [ready, animated, dock] })).toEqual([]);
});

it('rejects a nonportal immediately when the next action is still waiting for its target', () => {
    const portal = { ...box, abilities: { ...defaults, enabled: ['Teleport'] as const, destination: dock.id } };
    const rule: ObjectRule = {
        id: 'use',
        trigger: 'Interact',
        actions: [{ kind: 'Teleport', target: box.id }, { kind: 'Open', target: dock.id }]
    };
    const pasted = paste({ ...button, rules: [rule] });
    const id = pasted.disabledRules![0].rule.id;
    expect(validateWorld({ ...world, objects: [pasted] })).toEqual([]);
    const invalid = reconnectRule(pasted, id, { index: 0, target: dock.id });
    expect(validateWorld({ ...world, objects: [invalid, portal, dock] }).join(' ')).toMatch(/Teleport destination/);
    const changed = reconnectRule(pasted, id, { index: 0, target: portal.id });
    expect(validateWorld({ ...world, objects: [changed, portal, dock] })).toEqual([]);
    expect(validateWorld({ ...world, objects: [changed, box, dock] }).join(' ')).toMatch(/Teleport destination/);
    const ready = reconnectRule(changed, id, { index: 1, target: dock.id });
    expect(validateWorld({ ...world, objects: [ready, portal, dock] })).toEqual([]);
});

it('checks local library targets only once their disabled action has been connected', () => {
    const rule = { ...trigger, actions: [{ kind: 'Teleport', target: 'self' }, { kind: 'Open', target: 'self' }] } as const;
    const entry = (missing: number[]) => ({
        id: 'save',
        folder: 'Creations',
        format: 1,
        parent: '',
        kind: 'Creation',
        world: { ...world, objects: [{ ...button, disabledRules: [{ rule, missing }] }] }
    });
    expect(isVersion(entry([0, 1]))).toBe(true);
    expect(isVersion(entry([1]))).toBe(false);
});

it('counts active and paused rules against the same limit for editing, library and world files', () => {
    const rules = Array.from({ length: 7 }, (_, index) => ({ ...ring, id: 'rule-' + index }));
    const full = { ...partial, rules };
    const candidate = computeRuleCandidate(createRuleDraft(ring), full, [full, box]);
    expect(candidate.issue).toMatch(/8/);
    expect(candidate.item).toBeUndefined();
    const overflow = { ...full, rules: [...rules, ring] };
    expect(validateWorld({ ...world, objects: [overflow, box] }).join(' ')).toMatch(/8/);
    expect(isVersion({
        id: 'slot',
        folder: 'Creations',
        format: 1,
        parent: '',
        kind: 'Creation',
        world: { ...world, objects: [overflow] }
    })).toBe(false);
});

it('reindexes disabled rules after deleting an earlier rule and frees capacity when a disabled rule is discarded', () => {
    const source = paste({ ...button, rules: [ring, trigger] });
    const changed = removeRule(source, source.rules[0].id);
    expect(changed.disabledRules?.[0].position).toBe(0);
    const cleared = removeRule(changed, changed.disabledRules![0].rule.id);
    expect(cleared.rules).toEqual([]);
    expect(cleared.disabledRules).toBeUndefined();
});
