import { expect, it } from 'vitest';

import { littleFjordVillage, villagePlank } from '../../../../apps/fjordfall/src/games/village/little-fjord-village.ts';
import { openForBusiness } from '../../../../apps/fjordfall/src/games/village/open-for-business.ts';
import { moveObjects } from '../../../../apps/fjordfall/src/play/move-objects.ts';
import { computePlaySpace } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { resolveGuestActivity } from '../../../../apps/fjordfall/src/play/village/resident-guest.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

it('waits for a hand-drawn deck to lift, then unloads at the landing while a cart runs the road', () => {
    const village = littleFjordVillage('busy');
    expect(openForBusiness(village)).toBeUndefined();
    const plank = villagePlank(village);
    const world = openForBusiness({ ...village, objects: [...village.objects, plank] })!;
    expect(validateWorld(world)).toEqual([]);
    expect(openForBusiness(world)).toBeUndefined();
    const objects = world.objects.map((item) => new PlayObject(item));
    const body = (id: string) => objects.find((o) => o.item.id === id)!;
    const space = { ...computePlaySpace(objects, []), terrain: world.terrain };
    const run = (ticks: number) => {
        for (let t = 0; t < ticks; t++) {
            moveObjects([], space, t);
        }
    };
    expect(body('port-lever').item.rules[0].actions).toContainEqual({ kind: 'Toggle open', target: plank.id });
    body('port-light').lit = true;
    run(120);
    expect(body('market-cart').box.x).toBeGreaterThan(4);
    run(350);
    expect(body('mail-boat').box.x).toBeLessThan(-1);
    body('plank').open = true;
    run(550);
    expect(body('mail-crate').box.x).toBeGreaterThan(4);
    expect(resolveGuestActivity(body('cafe-table').item)).toBe('cafe');
});

it('leaves hand-painted roads, street obstacles and previous installations intact', () => {
    const village = littleFjordVillage('guard');
    const plank = villagePlank(village);
    const linked = { ...village, objects: [...village.objects, plank] };
    const business = openForBusiness(linked)!;
    expect(openForBusiness({
        ...business,
        objects: business.objects.filter((item) => item.id !== 'port-lever')
    })).toBeUndefined();
    const wall = { ...plank, x: 5, z: 7.5, id: 'wall' };
    expect(openForBusiness({ ...linked, objects: [...linked.objects, wall] })).toBeUndefined();
    const terrain = linked.terrain!;
    expect(openForBusiness({
        ...linked,
        terrain: { ...terrain, edits: { ...terrain.edits, '5,-1,7': 'Sand' } }
    })).toBeUndefined();
    expect(validateWorld(linked)).toEqual([]);
});
