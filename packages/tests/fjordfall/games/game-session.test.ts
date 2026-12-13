import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { instantiate, templates } from '../../../../apps/fjordfall/src/games/templates.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { SELF } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

for (const template of templates) {
    it('plays ' + template + ' to completion without editing the original', () => {
        const source = createWorld('original');
        const world = instantiate(source, template);
        expect(validateWorld(world)).toEqual([]);
        expect(source.objects).toHaveLength(0);
        const play = new SoloPlay(world);
        const inputs = new Map([['a', { ...idleInput, move: 1 }]]);
        if (template === 'Together') {
            inputs.set('b', { ...idleInput, move: 1 });
        }
        for (let i = 0; i < 280; i++) {
            play.advanceRoom(1 / 60, inputs);
        }
        const result = play.advanceRoom(0, inputs).get('a')!;
        expect(result.game?.result).toContain('won');
        expect(result.game?.scores[0].points).toBeGreaterThan(0);
        expect(new SoloPlay(world).advance(0, idleInput).game?.result).toBe('');
    });
}
it('stops score changes at timeout and refuses missing objectives', () => {
    const scene = instantiate(createWorld('race'), 'Race');
    const game = { ...scene.game!, seconds: 1 };
    expect(validateWorld({ ...scene, objects: [] })).not.toEqual([]);
    const play = new SoloPlay({ ...scene, game });
    for (let i = 0; i < 240; i++) {
        play.advance(1 / 60, { ...idleInput, move: i > 60 ? 1 : 0 });
    }
    const status = play.advance(0, idleInput).game!;
    expect(status.result).toContain('Time');
    expect(status.scores[0].points).toBe(0);
});

it('starts on the surface of an elevated Highlands spawn and can walk from it', () => {
    const scene = instantiate(createWorld('high'), 'Race');
    const terrain = createTerrain('Highlands', 512, 1);
    const world = { ...scene, terrain, game: { ...scene.game!, spawn: { x: 100, z: 100 } } };
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    expect(play.advance(0, idleInput).camera).toMatchObject({ x: 100, z: 100, y: 22.6 });
    expect(play.advance(1 / 60, { ...idleInput, move: 1 }).camera.z).toBeLessThan(100);
});

it('restores the checkpoint elevation on the hazard tick', () => {
    const scene = instantiate(createWorld('hills'), 'Obstacle course');
    const terrain = { ...createTerrain('Blank world', 512, 1), edits: { '0,0,7': 'Rock' as const } };
    const objects = scene.objects.map((item) => ({ ...item, x: 0 }));
    const play = new SoloPlay({ ...scene, terrain, objects });
    for (let i = 0; i < 120; i++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        if (i > 100 && frame.camera.z > 6) {
            expect(frame.camera).toMatchObject({ z: 7, y: 2.6 });
            return;
        }
    }
    throw new Error('Did not respawn');
});

it('promotes a spectator at spawn without collecting treasure at their exploration position', () => {
    const scene = instantiate(createWorld('shared'), 'Treasure');
    const play = new SoloPlay({ ...scene, game: { ...scene.game!, teams: true } });
    const access = new HostPermissions('host', 2, (id) => id);
    play.access = access;
    access.admit('guest', false);
    access.assign('guest', { role: 'Spectator', team: 'Red' });
    const walking = new Map([['guest', { ...idleInput, move: 1 }]]);
    for (let i = 0; i < 45; i++) {
        play.advanceRoom(1 / 60, walking);
    }
    access.assign('guest', { role: 'Player', team: 'Red' });
    const inputs = new Map([['guest', idleInput]]);
    const frame = play.advanceRoom(1 / 60, inputs).get('guest')!;
    expect(frame.camera.z).toBe(10);
    expect(frame.game?.scores).toEqual([{ name: 'Red', points: 0 }]);
    access.assign('guest', { role: 'Player', team: '' });
    expect(play.advanceRoom(0, inputs).get('guest')!.game?.scores).toEqual([{ name: 'Together', points: 0 }]);
});

it('keeps the collected Escape key when the host revokes driving', () => {
    const scene = instantiate(createWorld('shared'), 'Escape');
    const [key, exit] = scene.objects;
    const play = new SoloPlay({
        ...scene,
        objects: [key, {
            ...exit,
            rules: [{ id: 'enter', trigger: 'Interact', actions: [{ kind: 'Drive', target: SELF }] }]
        }]
    });
    const access = new HostPermissions('host', 2, (id) => id);
    play.access = access;
    access.admit('guest', false);
    const walk = new Map([['guest', { ...idleInput, move: 1 }]]);
    for (let i = 0; i < 120; i++) {
        const frame = play.advanceRoom(1 / 60, walk).get('guest')!;
        if (frame.prompt === 'Drive Exit' && frame.game?.inventory.includes('Key')) {
            break;
        }
    }
    const enter = new Map([['guest', { ...idleInput, interact: true }]]);
    const driving = play.advanceRoom(1 / 60, enter).get('guest')!;
    expect(driving.occupied).toBe(exit.id);
    expect(driving.game?.inventory).toEqual(['Key']);
    access.lock(exit.id, { owner: 'host', team: '', drive: true });
    const walking = play.advanceRoom(1 / 60, walk).get('guest')!;
    expect(walking.occupied).toBeUndefined();
    expect(walking.game?.inventory).toEqual(['Key']);
    for (let i = 0; i < 180; i++) {
        play.advanceRoom(1 / 60, walk);
    }
    expect(play.advanceRoom(0, walk).get('guest')!.game?.result).toContain('won');
});

it('ignores an early finish and awards both players a same-tick win once', () => {
    const scene = instantiate(createWorld('shared'), 'Race');
    const [first, second, finish] = scene.objects;
    const play = new SoloPlay({ ...scene, objects: [first, second, { ...finish, z: 9 }] });
    const forward = { ...idleInput, move: 1 };
    const players = new Map([['b', forward], ['a', forward]]);
    for (let tick = 0; tick < 120; tick++) {
        play.advanceRoom(1 / 60, players);
    }
    const halfway = play.advanceRoom(0, players).get('a')!.game!;
    expect(halfway.result).toBe('');
    expect(halfway.progress).toBe('2 / 3');
    const back = { ...idleInput, move: -1 };
    const returning = new Map([['b', back], ['a', back]]);
    for (let tick = 0; tick < 120; tick++) {
        play.advanceRoom(1 / 60, returning);
    }
    const result = play.advanceRoom(0, players).get('a')!.game!;
    expect(result.result).toBe('a + b won');
    expect(result.scores).toEqual([{ name: 'a', points: 30 }, { name: 'b', points: 30 }]);
});

it('does not collect treasure while flying overhead', () => {
    const world = instantiate(createWorld('air'), 'Treasure');
    const plane = setAbility({ ...world.objects[0], id: 'plane', z: 8.4 }, 'Fly', true);
    const scene = { ...world, objects: [...world.objects, plane] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene, plane.id);
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, { ...idleInput, lift: 1 });
    }
    for (let i = 0; i < 90; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const frame = play.advance(0, idleInput);
    expect(frame.poses.find((pose) => pose.id === plane.id)!.z).toBeLessThan(7);
    expect(frame.game?.inventory).toEqual([]);
});
