import { setAbility } from '../abilities/ability.ts';
import { extrude } from '../library/village/village-drawing.ts';
import { createObject, type FjordWorld, type GroundPoint } from '../world/fjord-world.ts';

export function packBasket(world: FjordWorld) {
    if (world.objects.some((item) => item.id === 'picnic-basket')) {
        return world;
    }
    const basket = setAbility(
        {
            ...createObject(world, 'picnic-basket', { x: 1.6, z: 4.5 }),
            name: 'Picnic basket',
            cargo: 'Lift',
            sketch: extrude(['  555  ', ' 5   5 ', ' 53345 ', '2222222', ' 25252 ', ' 22222 '], 5)
        },
        'Pick up',
        true
    );
    return { ...world, objects: [...world.objects, basket] };
}

export function picnicAtMarket(basket: GroundPoint & { readonly y: number; }, market: GroundPoint) {
    return Math.abs(basket.y) < .1 && market.z <= -2.5 &&
        Math.hypot(basket.x - market.x, basket.z - market.z) <= 2;
}

export function spreadBlanket(world: FjordWorld) {
    const market = world.objects.find((item) => item.id === 'market');
    if (!market || world.objects.some((item) => item.id === 'picnic-blanket')) {
        return world;
    }
    const point = { x: market.x + 1.55, z: market.z + 1.2 };
    const blanket = {
        ...createObject(world, 'picnic-blanket', { x: point.x + 1.55, z: point.z + 1.65 }),
        solid: false,
        name: 'Picnic blanket',
        sketch: extrude(['1414141414141414'], 9)
    };
    const objects = world.objects.map((item) =>
        item.id === 'picnic-basket' && !picnicAtMarket({ ...item, y: item.height ?? 0 }, market)
            ? { ...item, ...point, height: 0 }
            : item
    );
    return { ...world, objects: [...objects, blanket] };
}
