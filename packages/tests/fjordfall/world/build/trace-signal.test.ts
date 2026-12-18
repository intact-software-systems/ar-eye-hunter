import { expect, it } from 'vitest';

import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { mechanismClip } from '../../../../../apps/fjordfall/src/parts/mechanism-clip.ts';
import { createPart } from '../../../../../apps/fjordfall/src/parts/part-selection.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { signalRule } from '../../../../../apps/fjordfall/src/world/build/trace-signal.tsx';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('shore'), sketch: createTrout() };
const source = createObject(world, 'button', { x: 0, z: 7.6 });
const lamp = createObject(world, 'lamp', { x: 6, z: 4 });
const flash = { id: 'trace', target: lamp.id, part: '' };
const rotor = {
    ...createPart({ id: 'rotor', name: 'Wheel', light: lamp.light, blocks: [lamp.sketch.grid.findIndex(Boolean)] }),
    clip: mechanismClip({ kind: 'Motor', rpm: 60, axis: 'y', backwards: false })
};
const motion = { ...flash, part: rotor.id };
const press = { ...idleInput, interact: true };

it('lights just the recipient and refuses a duplicate flash without changing the existing rule', () => {
    const result = signalRule(source, [source, lamp], flash);
    const connected = result.item!;
    const scene = { ...world, objects: [connected, lamp] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    expect(play.advance(1 / 60, press).poses.map((pose) => pose.lit)).toEqual([false, true]);
    const duplicate = signalRule(connected, scene.objects, { ...flash, id: 'second' });
    expect(duplicate.issue).toContain('already');
    expect(connected.rules).toHaveLength(1);
    expect(source.rules).toHaveLength(0);
});

it('adds a manual switch alongside the original flash and shares the rule editor conflict check', () => {
    const target = { ...lamp, parts: [rotor] };
    const lit = signalRule(source, [source, target], flash).item!;
    const connected = signalRule(lit, [lit, target], { ...motion, id: 'spin' }).item!;
    const scene = { ...world, objects: [connected, target] };
    expect(connected.rules[0]).toEqual(lit.rules[0]);
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    expect(play.advance(1 / 60, press).poses[1].animations).toEqual([{ id: rotor.id, start: 1 }]);
    play.advance(1 / 60, idleInput);
    expect(play.advance(1 / 60, press).poses[1].animations).toEqual([]);
    expect(signalRule(connected, scene.objects, { ...motion, id: 'again' }).issue).toContain('one interaction');
});

it('rejects self links, missing targets, hidden parts and automatic clips', () => {
    expect(signalRule(source, [source], { ...flash, target: source.id }).item).toBeUndefined();
    expect(signalRule(source, [source], flash).item).toBeUndefined();
    for (const part of [{ ...rotor, hidden: true }, { ...rotor, ability: 'Automatic' as const }]) {
        expect(signalRule(source, [source, { ...lamp, parts: [part] }], motion).item).toBeUndefined();
    }
});

it('counts disconnected rules toward the eight-rule limit', () => {
    const disabledRules = Array.from({ length: 8 }, (_, index) => ({
        rule: { id: 'old-' + index, trigger: 'Interact' as const, actions: [{ kind: 'Flash lights' as const, target: 'missing' }] },
        missing: [0]
    }));
    const full = { ...source, disabledRules };
    const result = signalRule(full, [full, lamp], flash);
    expect(result.item).toBeUndefined();
    expect(result.issue).toContain('including disabled rules');
});
