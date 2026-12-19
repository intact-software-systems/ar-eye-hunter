import { expect, it } from 'vitest';
import { littleFjordVillage, villagePlank } from '../../../../apps/fjordfall/src/games/little-fjord-village.ts';
import { openForBusiness } from '../../../../apps/fjordfall/src/games/village-business.ts';
import { moveObjects } from '../../../../apps/fjordfall/src/play/move-objects.ts';
import { computePlaySpace } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { resolveGuestActivity } from '../../../../apps/fjordfall/src/play/resident-guest.ts';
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
