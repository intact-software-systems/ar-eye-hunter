import { expect, it } from 'vitest';

import {
    abilityConflict,
    abilityRules,
    setAbility
} from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import {
    createObject,
    createWorld,
    deleteObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('bay');
const fish = { ...createObject(world, 'fish', { x: 0, z: 7.6 }), sketch: createTrout() };
const drive = setAbility(fish, 'Drive', true);
it('keeps one drive control and makes horn and lights work on the first trip', () => {
    const again = setAbility(drive, 'Drive', true);
    expect(again).toEqual(drive);
    expect(abilityRules(again).filter((rule) => rule.trigger === 'Interact')).toHaveLength(1);
    const scene = { ...world, objects: [again] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe('fish');
    const frame = play.advance(1 / 60, { ...idleInput, honk: true, lights: true });
    expect(frame.sounds).toEqual(['Horn']);
    expect(frame.poses[0].lit).toBe(true);
});
it('keeps custom rules intact and names conflicting actions before applying', () => {
    const conflict = { ...drive, rules: [{ id: 'gate', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: 'self' }] }] } as const;
    expect(abilityConflict(conflict)).toMatch(/Drive.*Toggle open/);
    expect(validateWorld({ ...world, objects: [conflict] })).toContain(abilityConflict(conflict));
    expect(setAbility(conflict, 'Drive', false).rules).toEqual(conflict.rules);
});
it('rejects malformed configuration, duplicate abilities and incompatible pose owners', () => {
    for (
        const abilities of [{ enabled: ['Drive', 'Drive'], horn: true, lights: true }, { enabled: ['Fly'] }, { enabled: ['Script'], horn: true, lights: true }]
    ) {
        expect(validateWorld(JSON.parse(JSON.stringify({ ...world, objects: [{ ...drive, abilities }] })))).not.toEqual([]);
    }
    expect(abilityConflict(setAbility(drive, 'Follow', true))).toMatch(/Drive.*Follow/);
});
it('flies, switches camera and returns to driving without losing the seat', () => {
    const pilot = setAbility(drive, 'Fly', true);
    const play = new SoloPlay({ ...world, objects: [pilot] }, pilot.id);
    const ground = play.advance(1 / 60, idleInput);
    expect(ground.camera.z).toBeGreaterThan(pilot.z);
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, { ...idleInput, lift: 1 });
    }
    const sky = play.advance(1 / 60, { ...idleInput, camera: true });
    expect(sky.poses[0].y).toBeGreaterThan(3);
    expect(sky.camera.z).toBe(pilot.z);
    for (let i = 0; i < 120; i++) {
        play.advance(1 / 60, { ...idleInput, lift: -1 });
    }
    const landed = play.advance(1 / 60, idleInput);
    expect(landed.poses[0].y).toBe(0);
    expect(landed.occupied).toBe(pilot.id);
});
it('switches a steady lamp and carries and drops a creation', () => {
    const lamp = setAbility(setAbility(fish, 'Light up', true), 'Pick up', true);
    const play = new SoloPlay({ ...world, objects: [lamp] });
    const use = { ...idleInput, interact: true };
    const held = play.advance(1 / 60, use);
    expect(held.prompt).toContain('Drop');
    expect(held.poses[0].lit).toBe(true);
    const dropped = play.advance(1 / 60, use);
    expect(dropped.prompt).not.toContain('Drop');
});
it('never bypasses an Interact condition during preview', () => {
    const locked = {
        ...fish,
        rules: [{ id: 'locked', trigger: 'Interact', condition: { kind: 'Has item', name: 'Key' }, actions: [{ kind: 'Drive', target: 'self' }] }]
    } as const;
    const play = new SoloPlay({ ...world, objects: [locked] }, locked.id);
    expect(play.advance(1 / 60, idleInput).occupied).toBeUndefined();
});
it('flashes and spins around a chosen axis consistently at different render rates', () => {
    const spinner = setAbility(fish, 'Spin', true);
    const item = { ...spinner, abilities: { ...spinner.abilities!, axis: 'x' as const, spin: 90 } };
    for (const hz of [30, 60, 144]) {
        const play = new SoloPlay({ ...world, objects: [item] });
        for (let tick = 0; tick < hz; tick++) {
            play.advance(1 / hz, idleInput);
        }
        expect(play.advance(0, idleInput).poses[0].rx).toBeCloseTo(Math.PI / 2);
    }
});
it('moves to a waypoint and follows a player at a distance', () => {
    const path = setAbility(fish, 'Move', true);
    const moving = { ...path, abilities: { ...path.abilities!, route: [{ x: 4, z: 7.6 }] } };
    const move = new SoloPlay({ ...world, objects: [moving] });
    expect(move.advance(1 / 60, idleInput).poses[0].x).toBeGreaterThan(0);
    const follow = new SoloPlay({ ...world, objects: [setAbility(fish, 'Follow', true)] });
    expect(follow.advance(1 / 60, idleInput).poses[0].z).toBeGreaterThan(7.6);
});

it('removes linked objectives and teleport without discarding unrelated abilities', () => {
    const portal = setAbility(setAbility(fish, 'Light up', true), 'Teleport', true);
    const source = { ...portal, abilities: { ...portal.abilities!, destination: 'gate' } };
    const game = {
        instructions: '',
        seconds: 60,
        goal: 1,
        teams: false,
        spawn: { x: 0, z: 0 },
        objectives: [{ object: 'gate', kind: 'Finish', points: 1, item: '' }]
    } as const;
    const result = deleteObject({ ...world, objects: [source, { ...fish, id: 'gate', x: 5 }], game }, 'gate');
    expect(result.game?.objectives).toEqual([]);
    expect(result.objects[0].abilities?.enabled).toEqual(['Light up']);
    expect(result.objects[0].abilities?.destination).toBe('');
});

it('removes a portal’s dependent rules when deleting its destination', () => {
    const item = setAbility(fish, 'Teleport', true);
    const portal = {
        ...item,
        abilities: { ...item.abilities!, destination: 'gate' },
        rules: [{ id: 'jump', trigger: 'Interact', actions: [{ kind: 'Teleport', target: 'self' }] }]
    } as const;
    const button = {
        ...fish,
        id: 'button',
        z: 3,
        rules: [
            { id: 'send', trigger: 'Interact', actions: [{ kind: 'Teleport', target: fish.id }] },
            { id: 'light', trigger: 'Interact', actions: [{ kind: 'Light up', target: fish.id }] }
        ]
    } as const;
    const scene = { ...world, objects: [portal, button, { ...fish, id: 'gate', x: 6 }] };
    expect(validateWorld(scene)).toEqual([]);
    const result = deleteObject(scene, 'gate');
    expect(validateWorld(result)).toEqual([]);
    expect(result.objects[0].rules).toEqual([]);
    expect(result.objects[1].rules).toEqual([button.rules[1]]);
});

it('keeps a duplicate’s self rule when only the original portal loses its destination', () => {
    const item = setAbility(fish, 'Teleport', true);
    const original = {
        ...item,
        abilities: { ...item.abilities!, destination: 'gate' },
        rules: [{ id: 'jump', trigger: 'Interact', actions: [{ kind: 'Teleport', target: 'self' }] }]
    } as const;
    const copy = { ...original, id: 'copy', x: -7, abilities: { ...original.abilities, destination: 'other' } };
    const gate = { ...fish, id: 'gate', x: 7 };
    const other = { ...fish, id: 'other', x: 7, z: 2 };
    const scene = { ...world, objects: [original, copy, gate, other] };
    expect(validateWorld(scene)).toEqual([]);
    const result = deleteObject(scene, gate.id);
    expect(result.objects[0].rules).toEqual([]);
    expect(result.objects[1].rules).toEqual(copy.rules);
    expect(validateWorld(result)).toEqual([]);
});
