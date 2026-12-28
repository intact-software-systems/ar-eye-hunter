import { expect, it } from 'vitest';

import { bridgeTerrain } from '../../../../apps/fjordfall/src/games/broken-bridge.ts';
import {
    proposedCrossing,
    repairedVillage,
    timberCrossing
} from '../../../../apps/fjordfall/src/games/kept-crossing.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { restingCompanion } from '../../../../apps/fjordfall/src/play/companions/travelling-companion.ts';
import { resolveRainbowBridge } from '../../../../apps/fjordfall/src/play/effects/rainbow-bridge.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import { walkingFootprint } from '../../../../apps/fjordfall/src/play/physics/collision.ts';
import { computePlaySpace } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import {
    createObject,
    createWorld,
    type FjordWorld
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('post'), sketch: extrude(['5555', '5555'], 3), terrain: bridgeTerrain() };
const courier = createObject(world, 'post', { x: 0, z: 6 });
const neighbour = createObject(world, 'friend', { x: 0, z: -5 });
const route = { ...world, objects: [courier, neighbour] };

function delivers(local: FjordWorld) {
    const play = new SoloPlay(local);
    play.setCompanion({ home: local.objects[0], travelling: false, here: true, resting: [restingCompanion(neighbour)] });
    play.setRoutines(new Map([[courier.id, { x: 0, z: -4, post: neighbour.id }]]));
    for (let i = 0; i < 600; i++) {
        if (play.advance(1 / 60, idleInput).poses.some((pose) => pose.parcel === 'Delivered')) {
            return true;
        }
    }
    return false;
}

it('opens the broken span to a real post route in a fresh editable village', () => {
    expect(delivers(route)).toBe(false);
    const village = repairedVillage('saved');
    expect(village).toMatchObject({ id: 'saved', name: 'Bridge Village', objects: [{ name: 'Gold arch', solid: false }] });
    expect(village.objects[0]).not.toHaveProperty('behavior');
    expect(validateWorld(village)).toEqual([]);
    for (let x = -2; x < 2; x++) {
        for (let z = -2; z < 4; z++) {
            expect(terrainCell(village.terrain, { x, y: -1, z })).toBe('Wood');
            expect(terrainCell(village.terrain, { x, y: -2, z })).toBe('Water');
        }
    }
    expect(delivers({ ...village, objects: [...route.objects, ...village.objects] })).toBe(true);
});

it('proposes a nearby gap and keeps a timber deck without changing other edits or objects', () => {
    const before = structuredClone(route);
    const proposal = proposedCrossing(route)!;
    expect(proposal.start.x).toBe(0);
    const repaired = timberCrossing(route, proposal)!;
    expect(validateWorld(repaired)).toEqual([]);
    expect(repaired.objects).toBe(route.objects);
    expect(delivers(repaired)).toBe(true);
    expect(terrainCell(repaired.terrain!, { x: 0, y: -1, z: -5 })).toBe('Sand');
    expect(route).toEqual(before);
    expect(timberCrossing(repaired, proposal)).toBeUndefined();
});

it('keeps a live eastbound bridge over an edited lake and rejects an occupied deck', () => {
    const edits: Record<string, 'Water'> = {};
    for (let x = 2; x < 6; x++) {
        for (let z = -2; z < 3; z++) {
            edits[[x, -1, z].join(',')] = 'Water';
        }
    }
    const terrain = { ...createTerrain('Blank world', 256, 7), edits };
    const player = new Participant('solo', { point: walkingFootprint({ x: 0, z: .25 }), floor: 0 });
    player.yaw = -Math.PI / 2;
    const bridge = resolveRainbowBridge(player, { ...computePlaySpace([], []), terrain }).bridge!;
    const local = { ...world, terrain };
    const repaired = timberCrossing(local, bridge)!;
    expect(terrainCell(repaired.terrain!, { x: 3, y: -1, z: 0 })).toBe('Wood');
    expect(terrainCell(repaired.terrain!, { x: 3, y: -1, z: 2 })).toBe('Water');
    const object = createObject(local, 'boat', { x: 3.5, z: .5 });
    expect(timberCrossing({ ...local, objects: [object] }, bridge)).toBeUndefined();
    expect(timberCrossing(createWorld('cove'), bridge)).toBeUndefined();
    expect(proposedCrossing({ ...world, terrain: createTerrain('Blank world', 256, 7) })).toBeUndefined();
});

it('starts at the nearest bank instead of suggesting a long approach across dry land', () => {
    const edits: Record<string, 'Water'> = {};
    for (let x = -2; x <= 2; x++) {
        edits[[x, -1, -10].join(',')] = 'Water';
    }
    for (let z = -2; z <= 2; z++) {
        edits[[3, -1, z].join(',')] = 'Water';
    }
    const terrain = { ...createTerrain('Blank world', 256, 7), edits };
    const local = { ...world, terrain };
    expect(proposedCrossing(local)).toMatchObject({ direction: 'East', start: { x: 2, z: 0 } });
});

it('discovers a deck off the direct post route, including after a village reload', () => {
    const village = repairedVillage('home');
    const outside = { ...village, objects: [{ ...courier, x: 4 }, neighbour] };
    expect(delivers(JSON.parse(JSON.stringify(outside)))).toBe(true);
    const missing = structuredClone(outside);
    for (let x = -2; x < 2; x++) {
        missing.terrain.edits[[x, -1, 1].join(',')] = 'Water';
    }
    expect(delivers(missing)).toBe(false);
});

it('does not balance a wide courier on the lip of a narrow plank', () => {
    const village = repairedVillage('narrow');
    for (let z = -2; z < 4; z++) {
        for (const x of [-2, -1, 1]) {
            village.terrain.edits[[x, -1, z].join(',')] = 'Water';
        }
    }
    expect(delivers({ ...village, objects: [{ ...courier, sketch: extrude(['55555555555555555555555555555555'], 2) }, neighbour] })).toBe(false);
});

it('a larger walker waits briefly for the smaller one before starting across', () => {
    const little = { ...neighbour, x: 1, z: 8, scale: .4 };
    const village = { ...repairedVillage('saved'), objects: [courier, little] };
    const play = new SoloPlay(village);
    play.setCompanion({ home: courier, travelling: false, here: true, resting: [restingCompanion(little)] });
    play.setRoutines(new Map([[courier.id, { x: 0, z: -4 }], [little.id, { x: .8, z: -4 }]]));
    for (let i = 0; i < 30; i++) {
        play.advance(1 / 60, idleInput);
    }
    const poses = play.advance(0, idleInput).poses;
    expect(poses.find((p) => p.id === courier.id)?.z).toBe(courier.z);
    expect(poses.find((p) => p.id === little.id)!.z).toBeLessThan(little.z);
    for (let i = 0; i < 100; i++) {
        play.advance(1 / 60, idleInput);
    }
    expect(play.advance(0, idleInput).poses.find((p) => p.id === courier.id)!.z).toBeLessThan(courier.z);
});
