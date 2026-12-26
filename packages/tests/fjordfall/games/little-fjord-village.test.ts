import { expect, it } from 'vitest';

import { littleFjordVillage } from '../../../../apps/fjordfall/src/games/village/little-fjord-village.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { villageCrossing, VillageWalk } from '../../../../apps/fjordfall/src/play/village/village-walk.ts';
import { createObject, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const village = littleFjordVillage('my-village');
const deck = { ...createObject(village, 'fish', { x: 0, z: 1 }), name: 'Red fish', sketch: extrude(['444444444444'], 10), scale: 2 };

function withDeck(item: WorldObject) {
    return { ...village, objects: [...village.objects, item] };
}

it('waits for support, then carries one basket across an unassigned drawing', () => {
    expect(validateWorld(village)).toEqual([]);
    expect(villageCrossing(village).route).toBeUndefined();
    const world = withDeck(deck);
    expect(validateWorld(world)).toEqual([]);
    const walk = new VillageWalk(world);
    expect(walk.advance(0).z).toBe(5);
    expect(walk.advance(140).z).toBeLessThan(4);
    expect(walk.advance(500).delivered).toBe(true);
    expect(walk.advance(600).delivered).toBe(true);
});
it('rejects a gap, a raised or narrow deck, a painted shadow and a blocked exit', () => {
    for (const item of [{ ...deck, height: .6 }, { ...deck, z: 1.1 }, { ...deck, sketch: extrude(['44'], 10), scale: 2 }, { ...deck, solid: false }]) {
        expect(villageCrossing(withDeck(item)).route).toBeUndefined();
    }
    const wall = { ...deck, id: 'wall', z: -1 };
    expect(villageCrossing({ ...village, objects: [...village.objects, deck, wall] }).route).toBeUndefined();
});

it('requires continuous blocks even on a broad drawing and refuses a raised tail', () => {
    const gap = extrude(['4444    4444'], 10);
    const raised = extrude([' 4          ', '444444444444'], 10);
    for (const sketch of [gap, raised]) {
        expect(villageCrossing(withDeck({ ...deck, sketch })).route).toBeUndefined();
    }
});

it('returns to the bank when a moving deck disappears and only drops the basket once', () => {
    const walk = new VillageWalk(withDeck(deck));
    const pose = { id: 'fish', x: 0, y: 0, z: 1, yaw: 0, rx: 0, rz: 0, lit: false, animations: [] };
    walk.advance(0, [pose]);
    expect(walk.advance(170, [pose]).y).toBe(.2);
    expect(walk.advance(171, [{ ...pose, x: .1 }]).z).toBe(5);
    expect(walk.advance(200, []).delivered).toBe(false);
    walk.advance(201, [pose]);
    expect(walk.advance(600, [pose]).delivered).toBe(true);
    expect(walk.advance(601, []).z).toBe(-4);
});
