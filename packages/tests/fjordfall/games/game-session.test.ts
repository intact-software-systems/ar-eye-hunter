import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { GameSession } from '../../../../apps/fjordfall/src/games/session/game-session.ts';
import { instantiate, templates } from '../../../../apps/fjordfall/src/games/templates.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import { walkingFootprint } from '../../../../apps/fjordfall/src/play/physics/collision.ts';
import { blocked, computePlaySpace } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { SELF } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

for (const template of templates.filter((name) => name !== 'Sandbox')) {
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

it('lets divers walk down a submerged step while ordinary players stay on the water surface', async () => {
    const race = instantiate(createWorld('race'), 'Race');
    const edits: Record<string, 'Water'> = {};
    for (let z = 0; z <= 12; z++) {
        for (let y = -1; y >= (z < 9 ? -4 : -3); y--) {
            edits[[16, y, z].join(',')] = 'Water';
        }
    }
    const terrain = { ...createTerrain('Blank world', 256, 1), edits };
    const game = { ...race.game!, spawn: { x: 16.5, z: 10 }, objectives: [] };
    const world = { ...race, objects: [], terrain, game };
    const diving = { ...world, game: { ...game, diving: true } };
    expect(validateWorld(diving)).toEqual([]);
    const invalid = JSON.stringify({ ...world, game: { ...game, diving: 'true' } });
    expect((await readWorldFile(new File([invalid], 'reef.json'))).left).toBeTruthy();
    const play = new SoloPlay(diving);
    expect(play.advance(0, idleInput).camera.y).toBeCloseTo(-1.4);
    const surface = new SoloPlay(world);
    const forward = { ...idleInput, move: 1 };
    for (let i = 0; i < 30; i++) {
        play.advance(1 / 60, forward);
        surface.advance(1 / 60, forward);
    }
    expect(play.advance(0, idleInput).camera.y).toBeCloseTo(-2.4);
    expect(surface.advance(0, idleInput).camera.y).toBeCloseTo(1.6);
    for (let i = 0; i < 30; i++) {
        play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    expect(play.advance(0, idleInput).camera.y).toBeCloseTo(-1.4);
});

it('runs the underwater adventure in real water after reload and on the room director', async () => {
    expect(templates).toContain('Underwater adventure');
    const world = instantiate(createWorld('sea'), 'Underwater adventure');
    expect(validateWorld(world)).toEqual([]);
    const saved = JSON.stringify(world);
    const reloaded = await readWorldFile(new File([saved], 'reef.json'));
    const play = new SoloPlay(reloaded.right!);
    const director = new SoloPlay(world);
    const forward = { ...idleInput, move: 1 };
    const inputs = new Map([['diver', forward]]);
    const opening = play.advance(0, idleInput);
    expect(opening.camera.y).toBeLessThan(-1);
    for (const goal of world.game!.objectives) {
        expect(opening.poses.find((pose) => pose.id === goal.object)!.y).toBeLessThan(-2);
    }
    for (let i = 0; i < 120; i++) {
        play.advance(1 / 30, forward);
        director.advanceRoom(1 / 60, inputs);
        director.advanceRoom(1 / 60, inputs);
    }
    const solo = play.advance(0, idleInput);
    const guest = director.advanceRoom(0, inputs).get('diver')!;
    expect(solo.game?.result).toBe('solo won');
    expect(guest.game?.result).toBe('diver won');
    expect(guest.camera).toEqual(solo.camera);
    expect(guest.game?.inventory).toEqual(['Pearl', 'Coral', 'Shell']);
    expect(JSON.stringify(world)).toBe(saved);
});

it('keeps the reef fish swimming above the treasure without counting them as pickups', () => {
    const world = instantiate(createWorld('sea'), 'Underwater adventure');
    const fish = world.objects.filter((item) => item.swim);
    expect(fish.length).toBeGreaterThanOrEqual(2);
    const play = new SoloPlay(world);
    for (let i = 0; i < 90; i++) {
        play.advance(1 / 60, idleInput);
    }
    const frame = play.advance(0, idleInput);
    for (const swimmer of fish) {
        const pose = frame.poses.find((pose) => pose.id === swimmer.id)!;
        expect(Math.hypot(pose.x - swimmer.x, pose.z - swimmer.z)).toBeGreaterThan(.5);
        expect(pose.y).toBeLessThan(0);
        expect(pose.y).toBeGreaterThan(-4);
    }
    expect(frame.game?.progress).toBe('0 / 3');
});

it('keeps submerged checkpoints on the seabed when a hazard resets the diver', () => {
    const world = instantiate(createWorld('sea'), 'Underwater adventure');
    const game = world.game!;
    const objectives = game.objectives.map((goal, i) => ({ ...goal, kind: (['Checkpoint', 'Hazard', 'Finish'] as const)[i] }));
    const play = new SoloPlay({ ...world, game: { ...game, objectives } });
    for (let i = 0; i < 155; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const frame = play.advance(0, idleInput);
    expect(frame.camera.z).toBeGreaterThan(3);
    expect(frame.camera.y).toBeCloseTo(-2.4);
});

it('lets a diver set down a carried item on the seabed', () => {
    const world = instantiate(createWorld('sea'), 'Underwater adventure');
    const diver = new Participant('diver', { point: walkingFootprint(world.game!.spawn), floor: -4 });
    const pearl = new PlayObject(world.objects[0]);
    diver.pickUp(pearl);
    diver.collect({ ...idleInput, interact: true });
    diver.interactWith({ ...computePlaySpace([pearl], []), diving: true, terrain: world.terrain }, 1);
    expect(diver.held).toBeUndefined();
    expect(pearl.elevation).toBe(-4);
});

it('raises two halves of a gate as different builders deliver their materials, then resets cleanly', () => {
    expect(templates).toContain('Cooperative building');
    const world = instantiate(createWorld('valley'), 'Cooperative building');
    expect(validateWorld(world)).toEqual([]);
    const saved = JSON.stringify(world);
    const play = new SoloPlay(world);
    const inputs = new Map([['a', idleInput], ['b', idleInput]]);
    const start = play.advanceRoom(0, inputs).get('a')!;
    expect(start.game?.progress).toBe('Built 0 / 2');
    const gates = world.game!.objectives.filter((goal) => goal.kind === 'Build');
    expect(gates).toHaveLength(2);
    for (const gate of gates) {
        expect(start.poses.find((pose) => pose.id === gate.object)!.y).toBeLessThan(-2);
    }
    for (let tick = 0; tick < 190; tick++) {
        inputs.set('a', tick < 22 ? { ...idleInput, strafe: -1 } : { ...idleInput, move: 1 });
        inputs.set('b', tick < 14 ? { ...idleInput, strafe: 1 } : tick < 100 ? { ...idleInput, move: 1 } : idleInput);
        play.advanceRoom(1 / 60, inputs);
    }
    const partial = play.advanceRoom(0, inputs);
    expect(play.builtTogether('a')).toBe(false);
    expect(partial.get('a')?.game).toMatchObject({ progress: 'Built 1 / 2', inventory: [], result: '' });
    expect(partial.get('b')?.game).toMatchObject({ progress: 'Built 1 / 2', inventory: ['Copper'] });
    expect(partial.get('a')?.poses.find((pose) => pose.id === gates[0].object)?.y).toBe(0);
    inputs.set('a', idleInput);
    inputs.set('b', { ...idleInput, move: 1 });
    for (let tick = 0; tick < 100; tick++) {
        play.advanceRoom(1 / 60, inputs);
    }
    for (const frame of play.advanceRoom(0, inputs).values()) {
        expect(frame.game).toMatchObject({
            progress: 'Built 2 / 2',
            inventory: [],
            result: 'Together won',
            scores: [{ name: 'Together', points: 20 }]
        });
        for (const gate of gates) {
            expect(frame.poses.find((pose) => pose.id === gate.object)).toMatchObject({ y: 0, lit: true });
        }
    }
    expect(play.builtTogether('a')).toBe(true);
    expect(play.builtTogether('b')).toBe(true);
    expect(play.builtTogether('watcher')).toBe(false);
    expect(JSON.stringify(world)).toBe(saved);
    expect(new SoloPlay(world).advance(0, idleInput).game?.progress).toBe('Built 0 / 2');
});

it('does not award the same build twice or accept another material', () => {
    const source = instantiate(createWorld('cove'), 'Treasure');
    const goal = { ...source.game!.objectives[0], kind: 'Build' as const, item: 'Timber' };
    const game = new GameSession({ ...source.game!, goal: 0, teams: true, objectives: [goal, { ...goal, object: source.objects[1].id }] });
    const plank = new PlayObject(source.objects[0]);
    const players = ['a', 'b'].map((id) => new Participant(id, { point: walkingFootprint(plank.box), floor: 0 }));
    game.syncPlayers(players);
    const space = computePlaySpace([plank], players);
    const objects = new Map([[goal.object, plank]]);
    players[0].inventory.add('Copper');
    game.advance({ players, objects, space, tick: 1 });
    expect(game.status(players[0], 1).progress).toBe('Built 0 / 2');
    for (const player of players) {
        player.inventory.add('Timber');
    }
    game.advance({ players, objects, space, tick: 2 });
    game.advance({ players, objects, space, tick: 3 });
    expect(game.status(players[1], 3).scores).toEqual([{ name: 'Together', points: 10 }]);
    expect(players[0].inventory.has('Copper')).toBe(true);
    expect(players[1].inventory.has('Timber')).toBe(true);
    game.syncPlayers([players[1]]);
    expect(game.status(players[1], 4).scores).toEqual([{ name: 'Together', points: 10 }]);
});

for (const template of ['Cooperative building', 'Underwater adventure'] as const) {
    it('keeps sculpt edits on the drawing and off the ' + template + ' props', () => {
        const source = createWorld('mine');
        const sketch = { ...source.sketch, overrides: { 0: 2 } };
        const world = instantiate({ ...source, sketch }, template);
        expect(world.sketch).toEqual(sketch);
        expect(world.objects).toEqual(instantiate(source, template).objects);
    });
}

it('explains why a moving or airborne creation cannot be used as a stationary build site', () => {
    const world = instantiate(createWorld('gate'), 'Cooperative building');
    const tower = world.objects[1];
    for (const changed of [{ ...tower, height: 4 }, setAbility(tower, 'Pick up', true), setAbility(tower, 'Fly', true)]) {
        const objects = world.objects.map((object) => object === tower ? changed : object);
        expect(validateWorld({ ...world, objects })).toContain('Timber tower needs to stay on the ground and still to be a build site.');
    }
});

it('gives each builder a supply lane regardless of session order or who starts walking first', () => {
    for (const guest of ['a', 'z']) {
        for (const first of [guest, 'host']) {
            const world = instantiate(createWorld('gate'), 'Cooperative building');
            const play = new SoloPlay(world);
            play.access = new HostPermissions('host', 4, (id) => id, 'Play together');
            play.access.admit(guest, false);
            const forward = { ...idleInput, move: 1 };
            const inputs = new Map([['host', idleInput], [guest, idleInput]]);
            inputs.set(first, forward);
            for (let i = 0; i < 180; i++) {
                play.advanceRoom(1 / 60, inputs);
            }
            expect(play.advanceRoom(0, inputs).get('host')!.game?.progress).toBe('Built 1 / 2');
            inputs.set(first, idleInput);
            inputs.set(first === guest ? 'host' : guest, forward);
            for (let i = 0; i < 180; i++) {
                play.advanceRoom(1 / 60, inputs);
            }
            expect(play.builtTogether('host')).toBe(true);
        }
    }
});

it('reserves the second supply lane when a friend joins after the host has already built', () => {
    const play = new SoloPlay(instantiate(createWorld('gate'), 'Cooperative building'));
    play.access = new HostPermissions('host', 4, (id) => id, 'Play together');
    const forward = { ...idleInput, move: 1 };
    const inputs = new Map([['host', forward]]);
    for (let tick = 0; tick < 180; tick++) {
        play.advanceRoom(1 / 60, inputs);
    }
    expect(play.advanceRoom(0, inputs).get('host')!.game?.progress).toBe('Built 1 / 2');
    inputs.set('host', idleInput);
    play.access.admit('guest', true);
    inputs.set('guest', forward);
    for (let tick = 0; tick < 180; tick++) {
        play.advanceRoom(1 / 60, inputs);
    }
    expect(play.builtTogether('host')).toBe(true);
});
