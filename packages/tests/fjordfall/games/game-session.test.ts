import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { GameSession } from '../../../../apps/fjordfall/src/games/game-session.ts';
import { instantiate, templates } from '../../../../apps/fjordfall/src/games/templates.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import {
    blocked,
    computePlaySpace,
    PlayObject,
    walkingFootprint
} from '../../../../apps/fjordfall/src/play/play-space.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { SELF } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint } from '../../../../apps/fjordfall/src/world/footprint.ts';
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
    access.lock(exit.id, { owner: 'host', team: '', drive: true, carry: true });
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

it('collects a solid treasure exactly once when it blocks the walk', () => {
    const scene = instantiate(createWorld('solid'), 'Treasure');
    const [gem, ...rest] = scene.objects;
    const play = new SoloPlay({ ...scene, objects: [{ ...gem, solid: true }, ...rest] });
    const forward = { ...idleInput, move: 1 };
    for (let tick = 0; tick < 90; tick++) {
        play.advance(1 / 60, forward);
    }
    const frame = play.advance(0, idleInput);
    expect(frame.camera.z).toBeGreaterThan(7);
    expect(frame.game?.scores).toEqual([{ name: 'solo', points: 10 }]);
    expect(frame.game?.inventory).toEqual(['Amber']);
});

it('matches distinct players to pads regardless of who straddles both pads', () => {
    const scene = instantiate(createWorld('pads'), 'Together');
    function result(positions: number[]) {
        const game = new GameSession(scene.game!);
        const objects = new Map(scene.objects.map((item) => [item.id, new PlayObject(item)]));
        const players = positions.map((x, i) => new Participant(String(i), { point: walkingFootprint({ x, z: 6 }), floor: 0 }));
        game.syncPlayers(players);
        game.advance({ tick: 1, players, objects, space: computePlaySpace([...objects.values()], players) });
        return game.status(players[0], 1).result;
    }
    expect(result([0.4])).toBe('');
    expect(result([0.4, -0.3])).toBe('Together won');
    expect(result([-0.3, 0.4])).toBe('Together won');
});

it('counts the front of a vehicle touching a solid objective before its centre reaches it', () => {
    const scene = instantiate(createWorld('driving'), 'Treasure');
    const [gem, ...rest] = scene.objects;
    const vehicle = setAbility({ ...gem, id: 'car', z: 8.3, solid: true, sketch: { ...gem.sketch, depth: 12 } }, 'Drive', true);
    const world = { ...scene, objects: [{ ...gem, solid: true }, ...rest, vehicle] };
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world, vehicle.id);
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const frame = play.advance(0, idleInput);
    expect(frame.occupied).toBe('car');
    expect(frame.game?.inventory).toEqual(['Amber']);
});

it('collects a non-solid key when the side of a vehicle triggers its touch rule', () => {
    const scene = instantiate(createWorld('driving'), 'Escape');
    const [key, exit] = scene.objects;
    const vehicle = setAbility({ ...key, id: 'car', z: 8, solid: true, sketch: createTrout() }, 'Drive', true);
    const marker = {
        ...key,
        x: 3,
        z: 5,
        sketch: createTrout(),
        rules: [{ id: 'ring', trigger: 'Touch begins', actions: [{ kind: 'Play sound', target: SELF, sound: 'Bell' }] }] as const
    };
    const world = { ...scene, objects: [vehicle, marker, exit] };
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe(vehicle.id);
    for (let tick = 0; tick < 90; tick++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        if (frame.sounds.includes('Bell')) {
            expect(frame.game?.inventory).toEqual(['Key']);
            expect(frame.game?.scores).toEqual([{ name: 'solo', points: 10 }]);
            return;
        }
    }
    throw new Error('Vehicle missed the key');
});

it('respawns beside a solid checkpoint so the player can walk away', () => {
    const scene = instantiate(createWorld('safe'), 'Obstacle course');
    const [gate, rock] = scene.objects;
    const checkpoint = new PlayObject({ ...gate, solid: true });
    const hazard = new PlayObject(rock);
    const objects = new Map([[gate.id, checkpoint], [rock.id, hazard]]);
    const player = new Participant('walker', { point: walkingFootprint({ x: 0, z: 10 }), floor: 0 });
    const game = new GameSession(scene.game!);
    game.syncPlayers([player]);
    player.pedestrian = walkingFootprint({ x: 0, z: 7.54 });
    game.advance({ tick: 1, players: [player], objects, space: computePlaySpace([checkpoint, hazard], [player]) });
    expect(game.status(player, 1).progress).toBe('1 / 2');
    player.pedestrian = walkingFootprint(hazard.box);
    game.advance({ tick: 2, players: [player], objects, space: computePlaySpace([checkpoint, hazard], [player]) });
    expect(Math.abs(player.pedestrian.z - 7)).toBeLessThan(1);
    expect(blocked(player.pedestrian, computePlaySpace([checkpoint, hazard], []), false)).toBe(false);
});

for (const delay of [0, 5]) {
    it('leaves room to walk after two checkpoint respawns ' + delay + ' ticks apart', () => {
        const scene = instantiate(createWorld('shared'), 'Obstacle course');
        const [gate, rock, flag] = scene.objects;
        const world = { ...scene, objects: [gate, { ...rock, x: 0.34 }, flag] };
        expect(validateWorld(world)).toEqual([]);
        const play = new SoloPlay(world);
        const forward = { ...idleInput, move: 1 };
        for (let tick = 0; tick < 125; tick++) {
            play.advanceRoom(
                1 / 60,
                new Map([
                    ['a', tick < 116 ? forward : idleInput],
                    ['b', tick < delay ? idleInput : forward]
                ])
            );
        }
        const inputs = new Map([['a', forward], ['b', forward]]);
        const respawn = play.advanceRoom(0, inputs);
        const a = respawn.get('a')!.camera;
        const b = respawn.get('b')!.camera;
        expect(a.z).toBeGreaterThan(6.5);
        expect(b.z).toBeGreaterThan(6);
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(0.64);
        for (let tick = 0; tick < 15; tick++) {
            play.advanceRoom(1 / 60, inputs);
        }
        const moved = play.advanceRoom(0, inputs);
        expect(moved.get('a')!.camera.z).toBeLessThan(a.z - 0.9);
        expect(moved.get('b')!.camera.z).toBeLessThan(b.z - 0.9);
    });
}

it('keeps the drawing intact when setting up a rescue and tracks the trout until delivery', () => {
    const source = { ...createWorld('cove'), sketch: createTrout() };
    expect.soft(templates).toContain('Rescue');
    const world = instantiate(source, 'Rescue');
    expect(validateWorld(world)).toEqual([]);
    expect(world.sketch).toEqual(source.sketch);
    expect(world.objects.find((object) => object.name === 'Stranded trout')?.sketch.grid).toEqual(createTrout().grid);
    expect(world.game?.objectives.map((goal) => goal.kind)).toEqual(['Collect', 'Checkpoint', 'Hazard', 'Deliver']);
    const play = new SoloPlay(world);
    let carried = false;
    for (let tick = 0; tick < 400; tick++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        if (frame.game?.inventory.includes('Trout')) {
            carried = true;
            expect(frame.game.result).toBe('');
        }
    }
    expect(carried).toBe(true);
    expect(play.advance(0, idleInput).game).toMatchObject({ result: 'solo won', inventory: [], progress: '3 / 3' });
});

it('does not discard a drawing when replacing a course', () => {
    const source = { ...createWorld('cove'), sketch: createTrout() };
    expect(instantiate(source, 'Race').sketch).toEqual(source.sketch);
});

it('keeps a personal project name when starting a course', () => {
    const world = { ...createWorld('cove'), name: 'Our project' };
    expect(instantiate(world, 'Rescue').name).toBe('Our project');
});

it('fits the whole stranded trout inside the opening portrait view', () => {
    const world = instantiate(createWorld('cove'), 'Rescue');
    const trout = computeFootprint(world.objects[0]);
    const { camera } = new SoloPlay(world).advance(0, { ...idleInput, aspect: 390 / 844 });
    const distance = camera.z - trout.z - trout.depth / 2;
    const visible = 2 * distance * Math.tan(verticalFovDegrees * Math.PI / 360) * 390 / 844;
    const leftMargin = visible / 2 - Math.abs(camera.x - trout.x) - trout.width / 2;
    expect(390 * leftMargin / visible).toBeGreaterThan(56);
});
