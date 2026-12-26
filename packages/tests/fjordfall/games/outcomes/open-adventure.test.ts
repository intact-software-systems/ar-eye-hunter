import { expect, it } from 'vitest';

import { adventureIssue, openAdventure } from '../../../../../apps/fjordfall/src/games/outcomes/open-adventure.ts';
import { GameSession } from '../../../../../apps/fjordfall/src/games/session/game-session.ts';
import { Participant } from '../../../../../apps/fjordfall/src/play/participant.ts';
import { walkingFootprint } from '../../../../../apps/fjordfall/src/play/physics/collision.ts';
import { computePlaySpace } from '../../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { PlayObject } from '../../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

function start(theme: Parameters<typeof openAdventure>[1]) {
    const world = openAdventure(createWorld('mine'), theme);
    expect(validateWorld(world)).toEqual([]);
    const bodies = world.objects.map((o) => new PlayObject(o));
    const objects = new Map(bodies.map((o) => [o.item.id, o]));
    const player = new Participant('solo', { point: walkingFootprint(world.game.spawn), floor: 0 });
    const game = new GameSession(world.game, world.objects);
    let tick = 0;
    function advance(players = [player]) {
        game.advance({ tick: ++tick, players, objects, space: computePlaySpace(bodies, players) });
        return game.status(player, tick);
    }
    return { player, bodies, advance, game };
}

it.each(['stairs', 'dragon', 'lift'])('takes a villager home via %s and ignores an empty vehicle', (method) => {
    const { bodies, player, advance } = start('The Floating Village');
    const [villager, lift, home, dragon] = bodies;
    player.pedestrian = walkingFootprint(home.box);
    player.floor = home.elevation;
    expect(advance().result).toBe('');
    player.floor = 0;
    if (method === 'dragon') {
        player.driver = dragon;
        dragon.box = { ...dragon.box, x: villager.box.x, z: villager.box.z };
    }
    player.pedestrian = walkingFootprint(villager.box);
    expect(advance().result).toBe('');
    if (method === 'lift') {
        player.pedestrian = walkingFootprint(lift.box);
        for (let i = 0; i < 180; i++) {
            advance();
        }
    }
    else if (method === 'dragon') {
        dragon.box = { ...dragon.box, x: home.box.x, z: home.box.z };
        dragon.altitude = home.elevation;
    }
    else {
        player.pedestrian = walkingFootprint(home.box);
        player.floor = home.elevation;
    }
    expect(advance().result).toBe('Together won');
    expect(villager.lit).toBe(true);
    expect(villager.box.x).toBe(home.box.x - 1);
    const back = villager.box.z - villager.box.depth / 2;
    expect(back).toBeGreaterThan(home.box.z + home.box.depth / 2);
    if (method === 'lift') {
        expect(back).toBeGreaterThan(lift.box.z + lift.box.depth / 2);
    }
});

it('counts two distinct animals and lets the walker retry', () => {
    const { bodies: [first, second, home], player, advance } = start('The Great Migration');
    for (const target of [first, home, first, home]) {
        player.pedestrian = walkingFootprint(target.box);
        expect(advance().result).toBe('');
    }
    player.pedestrian = walkingFootprint(second.box);
    advance();
    player.pedestrian = walkingFootprint(home.box);
    expect(advance().result).toBe('Together won');
});

it('boards the lift on foot and finishes in the real terrain', () => {
    const world = openAdventure(createWorld('test'), 'The Floating Village');
    const play = new SoloPlay(world);
    for (let i = 0; i < 310; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(play.advance(0, idleInput).game?.result).toBe('Together won');
});

it('returns a stranded passenger on disconnect and abandons a hijacked lift', () => {
    const { player, bodies: [actor, lift], advance } = start('The Floating Village');
    player.pedestrian = walkingFootprint(actor.box);
    const origin = { ...actor.box };
    advance();
    advance([]);
    expect(actor.box).toEqual(origin);
    advance();
    player.pedestrian = walkingFootprint(lift.box);
    advance();
    actor.heldBy = 'other';
    for (let i = 0; i < 150; i++) {
        advance();
    }
    expect(advance().result).toBe('');
});

it.each([0, 1])('wakes a giant with just branch %i and commits no history', (choice) => {
    const { player, bodies, advance } = start('The Sleeping Mountain');
    player.pedestrian = walkingFootprint(bodies[2].box);
    expect(advance().result).toBe('');
    player.pedestrian = walkingFootprint(bodies[choice].box);
    advance();
    player.pedestrian = walkingFootprint(bodies[2].box);
    expect(advance()).toMatchObject({ result: 'Together won', progress: choice === 0 ? 'Song' : 'Sunrise' });
    expect(bodies[1 - choice].lit).toBe(false);
});
it('a firefly waits for a lit path even in daylight', () => {
    const { player, bodies: [fly, lamp, home], advance } = start('The Last Firefly');
    for (const marker of [fly, home, lamp]) {
        player.pedestrian = walkingFootprint(marker.box);
        expect(advance().result).toBe('');
    }
    player.pedestrian = walkingFootprint(home.box);
    expect(advance().result).toBe('Together won');
    expect(fly.lit && lamp.lit && home.lit).toBe(true);
});
it('builds track and runs a crane offline exactly once', () => {
    const world = openAdventure(createWorld('mine'), 'The Impossible Railway');
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    for (let i = 0; i < 420; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const finish = play.advance(0, idleInput);
    expect(finish.game).toMatchObject({ result: 'Together won', progress: 'Delivered 1 / 1' });
    const later = play.advance(.1, idleInput);
    expect(later.game?.progress).toBe(finish.game?.progress);
});
it('the second job can be handed to another player after a disconnect', () => {
    const { player, bodies: [track, crane, parcel], advance } = start('The Impossible Railway');
    const receiver = new Participant('receiver', { point: walkingFootprint(crane.box), floor: 0 });
    expect(advance([receiver]).result).toBe('');
    expect(track.altitude).toBeLessThan(0);
    player.pedestrian = walkingFootprint(track.box);
    advance([player]);
    advance([]);
    for (let i = 0; i < 240; i++) {
        advance([receiver]);
    }
    expect(advance([player, receiver]).result).toBe('Together won');
    expect(parcel.box.z).toBeCloseTo(track.box.z);
    expect(track.lit && parcel.lit && crane.lit).toBe(true);
});
it('can wake a dancing dragon by an alternate ending', () => {
    const { player, bodies: [, sun, dragon], advance } = start('The Festival of Dragons');
    player.pedestrian = walkingFootprint(sun.box);
    advance();
    player.pedestrian = walkingFootprint(dragon.box);
    expect(advance()).toMatchObject({ result: 'Together won', progress: 'Sunrise' });
});

it('warns when touching the song at spawn would prevent the sunrise branch', () => {
    const world = openAdventure(createWorld('test'), 'The Sleeping Mountain');
    expect(adventureIssue(world)).toBe('');
    const blocked = { ...world, game: { ...world.game, spawn: { x: 0, z: 7 } } };
    expect(adventureIssue(blocked)).toMatch(/spawn/i);
});

it('walks upstairs alongside the passenger without triggering the lift', () => {
    const play = new SoloPlay(openAdventure(createWorld('mine'), 'The Floating Village'));
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 80 && frame.camera.z > 7; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    for (let i = 0; i < 80 && frame.camera.x < 3; i++) {
        frame = play.advance(1 / 60, { ...idleInput, strafe: 1 });
    }
    for (let i = 0; i < 180 && frame.camera.z > -3; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.y).toBeGreaterThan(4);
    for (let i = 0; i < 80 && frame.camera.x > .5; i++) {
        frame = play.advance(1 / 60, { ...idleInput, strafe: -1 });
    }
    expect(frame.game?.result).toBe('Together won');
});

it('credits the escort in both views after the lift arrives', () => {
    const { player, bodies: [rabbit, lift], advance, game } = start('The Floating Village');
    const guest = new Participant('private-key', { point: walkingFootprint(rabbit.box), floor: 0 });
    const players = [player, guest];
    advance(players);
    guest.pedestrian = walkingFootprint(lift.box);
    for (let i = 0; i < 145; i++) {
        advance(players);
    }
    expect(advance(players).instruction).toBe('Player 2 brought Villager home');
    expect(game.status(guest, 148).instruction).toBe('You brought Villager home');
});
