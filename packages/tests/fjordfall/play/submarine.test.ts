import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { starter } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { createDeepBlue } from '../../../../apps/fjordfall/src/games/fantasy/create-deep-blue.ts';
import { journeyFor } from '../../../../apps/fjordfall/src/games/fantasy/journey-for.ts';
import { underwaterAdventure } from '../../../../apps/fjordfall/src/games/underwater-adventure.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const reef = underwaterAdventure(createWorld('edited-lagoon'));
const ride = setAbility(
    {
        ...createObject(reef, 'ride', { x: 16, z: 9 }),
        name: 'Silver fin',
        sketch: starter(['W']),
        material: 'Metal',
        speed: 6,
        forward: 0,
        turns: 0
    },
    'Drive',
    true
);
const lagoon = {
    ...reef,
    objects: [
        ride,
        { ...reef.objects[0], id: 'pearl' },
        { ...reef.objects[1], id: 'bell' }
    ],
    game: {
        ...reef.game!,
        quest: true,
        objectives: [
            { kind: 'Collect', object: 'pearl', item: 'Pearl', points: 10 },
            { kind: 'Deliver', object: 'bell', item: 'Pearl', points: 10 }
        ] as const
    }
};

it('steers a renamed metal submarine along the seabed and exits underwater', () => {
    const play = new SoloPlay(lagoon);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    expect(frame.poses.find((pose) => pose.id === 'ride')).toMatchObject({ y: -4, x: 16, z: 9 });
    for (let tick = 0; tick < 60; tick++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1, turn: .25 });
        expect(frame.camera.y).toBeLessThan(0);
    }
    const submarine = frame.poses.find((pose) => pose.id === 'ride')!;
    expect(frame.occupied).toBe('ride');
    expect(submarine.y).toBe(-4);
    expect(submarine.z).toBeLessThan(8);
    expect(submarine.x).toBeGreaterThan(16.2);
    const diver = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(diver.occupied).toBeUndefined();
    expect(diver.camera.y).toBeLessThan(0);
});

it('follows a raised seabed but stops before the hull would leave the water', () => {
    const terrain = lagoon.terrain!;
    const tall = { ...ride, sketch: starter(['W', 'W', 'W', 'W', 'W']) };
    const play = new SoloPlay({
        ...lagoon,
        objects: [tall, ...lagoon.objects.slice(1)],
        terrain: {
            ...terrain,
            edits: {
                ...terrain.edits,
                '16,-4,8': 'Sand',
                '16,-3,7': 'Sand',
                '16,-2,6': 'Sand',
                '16,-1,5': 'Sand'
            }
        }
    });
    play.startAtCreation('ride');
    for (let tick = 0; tick < 120; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const frame = play.advance(0, idleInput);
    const submarine = frame.poses.find((pose) => pose.id === 'ride')!;
    expect(submarine.y).toBe(-2);
    expect(submarine.z).toBeGreaterThanOrEqual(7);
    expect(submarine.z).toBeLessThan(7.1);
});

it('keeps the Split reef on the seabed when the player adds a light', () => {
    const world = createDeepBlue(createWorld('lit-reef'), ride);
    const objects = world.objects.map((item) => item.id === 'crag' ? setAbility(item, 'Light up', true) : item);
    const play = new SoloPlay({ ...world, objects });
    play.startAtCreation('ride');
    const frame = play.advance(1 / 60, idleInput);
    expect(frame.poses.find((pose) => pose.id === 'crag')).toMatchObject({ y: -11 });
});

it('keeps the starter submarine in third person while passing through the collected pearl', () => {
    const adventure = 'The Deep Blue';
    const source = { ...ride, sketch: starter(journeyFor(adventure)!.example.rows) };
    const world = createAdventure({ world: createWorld('pickup'), source, power: 'Drive', adventure });
    const play = new SoloPlay(world.right!);
    play.startAtCreation('ride');
    const input = { ...idleInput, move: 1, aspect: 390 / 844 };
    let frame = play.advance(1 / 60, input);
    expect(frame.poses.some((pose) => pose.id === 'pearl')).toBe(true);
    for (let tick = 0; tick < 120; tick++) {
        frame = play.advance(1 / 60, input);
        const submarine = frame.poses.find((pose) => pose.id === 'ride')!;
        expect(frame.camera.z - submarine.z).toBeGreaterThan(2);
    }
    expect(frame.game?.inventory).toEqual(['Pearl']);
    expect(frame.poses.some((pose) => pose.id === 'pearl')).toBe(false);
});

it('keeps an ordinary vehicle at the surface when diving outside the quest', () => {
    const play = new SoloPlay({ ...lagoon, game: { ...lagoon.game, quest: false } });
    play.startAtCreation('ride');
    for (let tick = 0; tick < 60; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const frame = play.advance(0, idleInput);
    expect(frame.occupied).toBe('ride');
    expect(frame.poses.find((pose) => pose.id === 'ride')).toMatchObject({ y: 0, z: 9 });
});
