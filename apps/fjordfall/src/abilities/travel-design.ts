import type {
    FjordWorld,
    TravelPart,
    WorldObject
} from '../world/fjord-world.ts';
import { defaults } from './ability.ts';
import { applyRecipe } from './motion-recipe.ts';
import { travelParts } from './travel-parts.ts';

export const travelPairs = { Fly: 'wings', Drive: 'wheels' } as const;
export type TravelControl = keyof typeof travelPairs;

export function proposeTravel(world: FjordWorld, item: WorldObject, name: TravelControl): WorldObject | string {
    const { horn, lights, enabled } = item.abilities ?? defaults;
    const model = applyRecipe({
        world,
        item,
        recipe: { kind: name === 'Fly' ? 'Fly' : 'Vehicle', speed: item.speed, horn, lights },
        trackId: '',
        destination: ''
    });
    const pair = travelPairs[name];
    if (typeof model === 'string' || enabled.includes(name) || item.travelDesign?.[pair]) {
        return model;
    }
    return withTravelPart(model, pair, travelParts[pair]);
}

export function withTravelPart(
    item: WorldObject,
    pair: keyof typeof travelParts,
    part: TravelPart | undefined
): WorldObject {
    const { travelDesign, ...rest } = item;
    const wings = pair === 'wings' ? part : travelDesign?.wings;
    const wheels = pair === 'wheels' ? part : travelDesign?.wheels;
    if (wings && wheels) {
        return { ...rest, travelDesign: { version: 1, wings, wheels } };
    }
    if (wings) {
        return { ...rest, travelDesign: { version: 1, wings } };
    }
    return wheels ? { ...rest, travelDesign: { version: 1, wheels } } : rest;
}
