import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { copyWorld } from '../../../../apps/fjordfall/src/library/placement/copy-world.ts';
import { externalReferences } from '../../../../apps/fjordfall/src/library/placement/external-references.ts';
import { mechanismClip } from '../../../../apps/fjordfall/src/parts/mechanism-clip.ts';
import type { ObjectPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const pivot = world.sketch.grid.findIndex(Boolean);
const rotor: ObjectPart = {
    id: 'shaft',
    name: 'Rotor',
    blocks: [pivot],
    pivot,
    axis: 'x',
    travel: 1,
    locked: false,
    hidden: false,
    light: '#ffee00',
    ability: 'Manual',
    clip: mechanismClip({ kind: 'Motor', axis: 'x', rpm: 30, backwards: false })
};
const lid: ObjectPart = { ...rotor, name: 'Lid', clip: mechanismClip({ kind: 'Hinge', axis: 'x', degrees: 90, backwards: false }) };
const switchboard: WorldObject = {
    ...createObject(world, 'lever', { x: 0, z: 7.6 }),
    parts: [rotor],
    rules: [{
        id: 'power',
        trigger: 'Interact',
        actions: [
            { kind: 'Toggle animation', target: 'self', name: 'shaft' },
            { kind: 'Toggle animation', target: 'chest', name: 'shaft' }
        ]
    }]
};
const chest = { ...createObject(world, 'chest', { x: 6, z: 7.6 }), parts: [lid] };
const scene = { ...world, objects: [switchboard, chest] };
it('starts and stops two different mechanisms from one switch even after copying their world', () => {
    let index = 0;
    expect(validateWorld(scene)).toEqual([]);
    const copy = copyWorld(scene, new Map(), () => 'copy' + ++index).right!;
    expect(validateWorld(copy)).toEqual([]);
    for (const level of [scene, copy]) {
        const play = new SoloPlay(level);
        const press = { ...idleInput, interact: true };
        expect(play.advance(0, idleInput).poses.every((pose) => !pose.animations.length)).toBe(true);
        const first = play.advance(1 / 60, press);
        expect(first.poses.map((pose) => pose.animations)).toEqual(level.objects.map((item) => [{ id: item.parts![0].id, start: 1 }]));
        play.advance(1 / 60, idleInput);
        expect(play.advance(1 / 60, press).poses.map((pose) => pose.animations)).toEqual([[], []]);
    }
});
it('requires the referenced part on the specific drawing and reports both missing links', () => {
    expect(validateWorld({ ...scene, objects: [switchboard, { ...chest, parts: [{ ...lid, id: 'other' }] }] })).toContain('Choose an animated part.');
    expect(externalReferences({ ...scene, objects: [switchboard] })).toEqual(['chest', 'chest/shaft']);
});
it('rejects wiring the same interaction to toggle its own part twice', () => {
    expect(validateWorld({ ...scene, objects: [{ ...switchboard, parts: [{ ...rotor, ability: 'Interact' }] }, chest] })).toContain(
        'This part already switches on interaction.'
    );
});

it('keeps switch actions from cancelling each other or another Interact action', () => {
    const [power] = switchboard.rules;
    for (const kind of ['Start animation', 'Stop animation', 'Toggle animation'] as const) {
        const action = { kind, target: 'lever', name: 'shaft' };
        const other = { id: 'other', trigger: 'Interact' as const, actions: [action] };
        for (const rules of [[power, other], [other, power], [{ ...power, actions: [...power.actions, action] }]]) {
            expect(validateWorld({ ...scene, objects: [{ ...switchboard, rules }, chest] })).toContain('Choose one interaction for each switched part.');
        }
    }
});
