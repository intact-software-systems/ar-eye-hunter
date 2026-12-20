import { expect, it } from 'vitest';

import { littleFjordVillage, villagePlank } from '../../../../apps/fjordfall/src/games/village/little-fjord-village.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { resolveGuestActivity } from '../../../../apps/fjordfall/src/play/village/resident-guest.ts';
import { assignUse, seatFits } from '../../../../apps/fjordfall/src/play/village/village-use.ts';
import { villageCrossing, VillageWalk } from '../../../../apps/fjordfall/src/play/village/village-walk.ts';
import type { FjordWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = littleFjordVillage('market');
const chair = { ...villagePlank(world), sketch: extrude(['5555555'], 6), scale: 1 };

it('lets a small visitor use a seat, but a giant needs a larger drawing', () => {
    const seat = assignUse(chair, 'Seat');
    expect(seatFits(seat, .45)).toBe(true);
    expect(seatFits(seat, 1.2)).toBe(false);
    expect(seatFits({ ...seat, scale: 2 }, 1.2)).toBe(true);
    expect(resolveGuestActivity(seat)).toBe('sit');
    expect(resolveGuestActivity(assignUse(seat, 'None'))).toBeUndefined();
});
it('saves a use and can turn off a crossing without deleting it', () => {
    const span = assignUse(villagePlank(world), 'Crossing');
    const quiet = { ...world, objects: [...world.objects, assignUse(span, 'None')] };
    expect(validateWorld(quiet)).toEqual([]);
    expect(villageCrossing(quiet).route).toBeUndefined();
    expect(villageCrossing({ ...world, objects: [...world.objects, span] }).route).toBeDefined();
});
it('uses a light without stripping a drawing’s own lamp on removal', () => {
    const lamp = world.objects.find((item) => item.id === 'port-light')!;
    expect(assignUse(assignUse(lamp, 'Light'), 'None').abilities).toEqual(lamp.abilities);
    expect(assignUse(assignUse(chair, 'Light'), 'None').abilities).toBeUndefined();
});
it('stops when a roof drops straight down on the route', () => {
    const deck = villagePlank(world);
    const roof = assignUse({ ...deck, id: 'roof', z: 3 }, 'Shelter');
    const walk = new VillageWalk({ ...world, objects: [...world.objects, deck, roof] });
    const pose = { id: deck.id, x: 0, y: 0, z: 1, yaw: 0, rx: 0, rz: 0, lit: false, animations: [] };
    walk.advance(0, [pose]);
    expect(walk.advance(140, [pose, { ...pose, id: 'roof', z: 3, y: 2 }]).z).toBeLessThan(3);
    expect(walk.advance(141, [pose, { ...pose, id: 'roof', z: 3, y: 0 }]).z).toBe(5);
});

it('prefers a marked side lane when the short path is blocked, then returns to the short lane', () => {
    const span = villagePlank(world);
    const wall = { ...chair, id: 'wall', x: 0, z: 3 };
    const terrain = world.terrain!;
    const withRoad: FjordWorld = {
        ...world,
        terrain: { ...terrain, edits: { ...terrain.edits, '1,-1,3': 'Road' } }
    };
    const blocked = { ...withRoad, objects: [...world.objects.filter((item) => item.id !== 'port-light'), span, wall] };
    expect(villageCrossing(blocked).route?.lane).toBe(1);
    expect(villageCrossing({ ...withRoad, objects: [...world.objects, span] }).route?.lane).toBe(0);
    const closed = { ...wall, scale: 2, sketch: extrude(['5555555555555555'], 3) };
    expect(villageCrossing({ ...withRoad, objects: [...world.objects, span, closed] }).route).toBeUndefined();
});
