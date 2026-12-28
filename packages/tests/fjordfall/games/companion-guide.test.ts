import { expect, it } from 'vitest';

import { createGuideReader } from '../../../../apps/fjordfall/src/controls/session/rendering/create-display-reader.ts';
import { starter, starterPatterns } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { companionGuide, computeRockClearance } from '../../../../apps/fjordfall/src/games/companion-guide.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { GameSession } from '../../../../apps/fjordfall/src/games/session/game-session.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import { walkingFootprint } from '../../../../apps/fjordfall/src/play/physics/collision.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('reports the first Rescue objective without awarding points or giving the player a trout', () => {
    const world = instantiate(createWorld('test'), 'Rescue');
    const game = new GameSession(world.game!, world.objects);
    const player = new Participant('solo', { point: walkingFootprint({ x: 0, z: 7 }), floor: 0 });
    game.syncPlayers([player]);
    expect(game.nextObjective(player)).toBe('marker-0');
    expect(game.status(player, 0).inventory).toEqual([]);
    expect(game.status(player, 0).scores[0].points).toBe(0);
});

const ride = { yaw: 0, id: 'ride', x: 0, y: 0, z: 7 };
const trout = { yaw: 0, id: 'marker-0', x: 0, y: 0, z: 3.5 };
const rocks = { yaw: 0, id: 'marker-2', x: 3, y: 0, z: -3 };

it('leads a plane over the actual Split Rock before descending to finish the quest', () => {
    const world = createWorld('island');
    const source = { ...createObject(world, 'plane', { x: 0, z: 7 }), sketch: starter(starterPatterns.Plane) };
    const project = createAdventure({ world, source, adventure: 'The Lost Lighthouse', power: 'Fly', rocky: true }).right!;
    const clearance = computeRockClearance(project, 'The Lost Lighthouse');
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    play.setCompanion({ home: source, here: false, travelling: true, movement: 'Fly' });
    let frame = play.advance(0, idleInput);
    function fly(ticks: number, lift: number) {
        for (let i = 0; i < ticks; i++) {
            frame = play.advance(1 / 60, { ...idleInput, move: 1, lift });
        }
        const origin = frame.poses.find((pose) => pose.id === 'ride')!;
        const target = play.companionTarget;
        return target && companionGuide({ target, origin, poses: frame.poses, clearance, yaw: frame.camera.yaw });
    }
    fly(80, 0);
    expect(fly(15, 1)).toContain('Climb');
    expect(fly(11, 1)).toContain('Stay above');
    expect(fly(48, 0)).toContain('Descend');
    fly(26, -1);
    expect(fly(180, 0)).toBeUndefined();
    expect(frame.game?.result).toBe('solo won');
});

it('guides toward the live Rescue marker as I turn, climb and pass it', () => {
    const guide = { target: trout.id, poses: [trout, rocks], origin: ride, yaw: 0, hazard: rocks.id };
    expect(companionGuide(guide)).toBe('Trout · Ahead · 4 m');
    expect(companionGuide({ ...guide, yaw: Math.PI / 2 })).toContain('Right');
    expect(companionGuide({ ...guide, yaw: -Math.PI / 2 })).toContain('Left');
    expect(companionGuide({ ...guide, yaw: Math.PI })).toContain('Turn around');
    expect(companionGuide({ ...guide, origin: { ...ride, y: 5 } })).toContain('Descend');
    expect(companionGuide({ ...guide, poses: [] })).toBeUndefined();
});

it('warns on approach to the actual rocks and clears the warning after passing them', () => {
    const shelter = { yaw: 0, id: 'marker-3', x: 0, y: 0, z: -8 };
    const guide = { target: shelter.id, poses: [shelter, rocks], origin: { ...ride, z: 0 }, yaw: 0, hazard: rocks.id };
    expect(companionGuide(guide)).toContain('Rocks on right');
    expect(companionGuide({ ...guide, origin: { ...ride, z: -5 } })).toBe('Shelter · Ahead · 3 m');
    expect(companionGuide({ ...guide, poses: [shelter, { ...rocks, x: -2 }] })).toContain('Rocks on left');
});

it('guides the crossing around Split Rock before calling for descent at the sea gate', () => {
    const gate = { yaw: 0, id: 'sea-gate', x: 0, y: 0, z: -9 };
    const rock = { yaw: 0, id: 'split-rock', x: 0, y: 0, z: -4.5 };
    const guide = {
        target: gate.id,
        clearance: { id: 'split-rock', target: 'sea-gate', obstacle: { height: 2.4, width: 1.8, depth: .6 }, vehicle: { width: 1, depth: 1, height: 1 } },
        poses: [gate, rock],
        origin: { ...ride, z: 1 },
        yaw: 0
    };
    expect(companionGuide(guide)).toContain('Sea gate · Split Rock');
    expect(companionGuide({ ...guide, origin: { ...ride, z: 0, y: 4 } })).not.toContain('Descend');
    expect(companionGuide({ ...guide, origin: { ...ride, z: -6, y: 4 } })).toContain('Descend');
    expect(companionGuide({ ...guide, poses: [gate] })).toBe('Sea gate · Ahead · 10 m');
    expect(companionGuide({ ...guide, target: 'lighthouse', poses: [{ ...gate, id: 'lighthouse' }] })).toContain('Lighthouse');
});

it('asks a low pilot to climb until the entire ride is safely over Split Rock', () => {
    const gate = { yaw: 0, id: 'sea-gate', x: 0, z: -9, y: 0 };
    const rock = { yaw: 0, id: 'split-rock', x: 0, z: -4.5, y: 0 };
    const guide = {
        target: gate.id,
        poses: [gate, rock],
        yaw: 0,
        clearance: { id: 'split-rock', target: 'sea-gate', obstacle: { height: 2.4, width: 1.8, depth: .6 }, vehicle: { width: 3, depth: 2, height: 1 } }
    };
    expect(companionGuide({ ...guide, origin: { yaw: 0, x: 0, z: -.65, y: 1.75 } })).toContain('Climb');
    expect(companionGuide({ ...guide, origin: { yaw: 0, x: 2, z: -4, y: 0 } })).toContain('Steer around');
    expect(companionGuide({ ...guide, origin: { yaw: 0, x: 0, z: -5, y: 4 } })).toContain('Stay above');
    expect(companionGuide({ ...guide, origin: { yaw: 0, x: 0, z: -8, y: 4 } })).toContain('Descend');
});

it('guides a diver on the sea floor without asking them to descend after exiting the sub', () => {
    const world = createWorld('dive');
    const source = { ...createObject(world, 'sub', { x: 0, z: 0 }), sketch: starter(['WWW']) };
    const project = createAdventure({ world, source, adventure: 'The Deep Blue', power: 'Drive' }).right!;
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    play.setCompanion({ home: source, here: false, travelling: true });
    const frame = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(frame.occupied).toBeUndefined();
    const guide = createGuideReader({ world: project, play });
    expect(guide(frame)).toMatch(/^Pearl · (Ahead|Left|Right)/);
});

it('offers both paths around the reef until the diver is clear of it', () => {
    const world = createWorld('reef');
    const source = { ...createObject(world, 'sub', { x: 0, z: 0 }), sketch: starter(['WWW']) };
    const project = createAdventure({ world, source, adventure: 'The Deep Blue', power: 'Drive' }).right!;
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    play.setCompanion({ home: source, here: false, travelling: true });
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 105; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const origin = frame.poses.find((pose) => pose.id === 'ride')!;
    const target = play.companionTarget!;
    expect(target).toBe('bell');
    const guide = { target, origin, poses: frame.poses, yaw: frame.camera.yaw, clearance: computeRockClearance(project, 'The Deep Blue') };
    const readGuide = createGuideReader({ world: project, play });
    expect(readGuide(frame)).toMatch(/kelp left or coral right/i);
    expect(companionGuide({ ...guide, yaw: Math.PI })).toContain('Turn around');
    expect(companionGuide({ ...guide, origin: { ...origin, z: -12 } })).toContain('Ahead');
});

it.each(['Ground', 'Fly', 'Swim'] as const)('keeps a %s companion visible at airship height and guiding to the crown', (movement) => {
    const world = createWorld('cloud');
    const source = { ...createObject(world, 'airship', { x: 0, z: 0 }), sketch: starter(['WWW']) };
    const project = createAdventure({ world, source, adventure: 'Cloud Kingdom', power: 'Fly' }).right!;
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    const visitor = play.setCompanion({ home: source, here: false, travelling: true, movement });
    const guide = createGuideReader({ world: project, play });
    let frame = play.advance(1 / 60, idleInput);
    const ride = frame.poses.find((pose) => pose.id === 'ride')!;
    const scout = frame.poses.find((pose) => pose.id === visitor?.id);
    expect(scout?.y).toBeGreaterThanOrEqual(ride.y);
    expect(guide(frame)).toContain('Star');
    for (let tick = 0; tick < 105; tick++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(guide(frame)).toContain('Sky Crown');
    for (let tick = 0; tick < 90; tick++) {
        frame = play.advance(1 / 60, { ...idleInput, lift: 1 });
    }
    expect(guide(frame)).toMatch(/over|above/i);
});

it.each(['Ground', 'Fly', 'Swim'] as const)('guides the %s companion around the basalt teeth on Dragon Island', (movement) => {
    const world = createWorld('dragon');
    const source = { ...createObject(world, 'lizard', { x: 0, z: 0 }), sketch: starter(['WWW']) };
    const project = createAdventure({ world, source, adventure: 'Dragon Island', power: 'Walk' }).right!;
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    const visitor = play.setCompanion({ home: source, here: false, travelling: true, movement });
    const guide = createGuideReader({ world: project, play });
    let frame = play.advance(1 / 60, idleInput);
    expect(frame.poses.some((pose) => pose.id === visitor?.id)).toBe(true);
    expect(guide(frame)).toContain('Ember');
    for (let tick = 0; tick < 240 && !frame.game?.inventory.length; tick++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.game?.inventory).toEqual(['Ember']);
    expect(guide(frame)).toMatch(/fire left or ice right/i);
});

it.each(
    [
        { adventure: 'The Enchanted Forest', target: 'dawn-lamp', hint: 'Mushrooms left or fireflies right' },
        { adventure: 'The Forgotten Valley', target: 'forge', hint: 'Pines left or mill wheels right' }
    ] as const
)('guides a swimming friend along the two land routes in $adventure', ({ adventure, target, hint }) => {
    const world = createWorld('forest');
    const source = { ...createObject(world, 'lamp', { x: 0, z: 0 }), sketch: starter(['W']) };
    const project = createAdventure({ world, source, adventure, power: 'Drive' }).right!;
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    const visitor = play.setCompanion({ home: source, here: false, travelling: true, movement: 'Swim' });
    const guide = createGuideReader({ world: project, play });
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 300 && play.companionTarget !== target; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.poses.some((pose) => pose.id === visitor?.id)).toBe(true);
    expect(guide(frame)).toBe(hint);
});
