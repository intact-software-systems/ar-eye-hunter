import { expect, it } from 'vitest';

import {
    packBasket,
    picnicAtMarket,
    spreadBlanket
} from '../../../../apps/fjordfall/src/games/picnic.ts';
import { littleFjordVillage } from '../../../../apps/fjordfall/src/games/village/little-fjord-village.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

it('opens the picnic only when a carried or hoisted basket comes down beside the market', () => {
    const village = littleFjordVillage('day');
    const world = packBasket(village);
    expect(validateWorld(world)).toEqual([]);
    const basket = world.objects.at(-1)!;
    expect(basket.cargo).toBe('Lift');
    expect(basket.abilities?.enabled).toContain('Pick up');
    expect(packBasket(world)).toBe(world);
    const market = world.objects.find((item) => item.id === 'market')!;
    const arrival = { x: market.x, z: market.z + 1, y: 0 };
    expect(picnicAtMarket(arrival, market)).toBe(true);
    expect(picnicAtMarket({ ...arrival, y: 3 }, market)).toBe(false);
    expect(picnicAtMarket({ ...arrival, z: 4 }, market)).toBe(false);
    const kept = spreadBlanket(world);
    expect(validateWorld(kept)).toEqual([]);
    expect(spreadBlanket(kept)).toBe(kept);
    expect(picnicAtMarket({ ...kept.objects.find((item) => item.id === basket.id)!, y: 0 }, market)).toBe(true);
    expect(kept.objects.find((item) => item.name === 'Picnic blanket')).toBeDefined();
    expect(kept.objects.slice(0, village.objects.length)).toEqual(village.objects);
});

it('leaves a hand-positioned basket at the intended place and avoids the lane', () => {
    const world = packBasket(littleFjordVillage('edited'));
    const basket = { ...world.objects.at(-1)!, x: -1.25, z: -4 };
    const next = spreadBlanket({ ...world, objects: [...world.objects.slice(0, -1), basket] });
    expect(next.objects.find((item) => item.id === basket.id)).toEqual(basket);
    expect(validateWorld(next)).toEqual([]);
});
