import type {
    FjordWorld,
    TravelPart,
    WorldObject
} from '../world/fjord-world.ts';
import { defaults, setAbility } from './ability.ts';
import { applyRecipe } from './recipes/motion-recipe.ts';
import { travelParts } from './travel-parts.ts';

export const gaits = ['Walk', 'Crawl'] as const;
export type Gait = typeof gaits[number];

export function activeGait(item: WorldObject) {
    return item.abilities?.enabled.includes('Drive') ? item.travelDesign?.gait?.kind : undefined;
}

export function groundSpeed(item: WorldObject) {
    const gait = activeGait(item);
    return gait ? Math.min(gait === 'Crawl' ? 2 : 4, item.speed) : item.speed;
}

interface GaitChoice {
    readonly kind: Gait;
    readonly tint?: number;
    readonly painted?: true;
}

export function withGait(item: WorldObject, choice: GaitChoice): WorldObject {
    const current = item.travelDesign?.gait;
    const { kind, tint = current?.tint ?? 0xff514a, painted = current?.painted } = choice;
    const wings = item.travelDesign?.wings;
    return {
        ...item,
        travelDesign: {
            version: 1,
            gait: { kind, tint, ...(painted ? { painted: true as const } : {}) },
            ...(wings ? { wings } : {})
        }
    };
}

export function withoutGait(item: WorldObject): WorldObject {
    if (!item.travelDesign?.gait) {
        return item;
    }
    const { travelDesign, ...rest } = item;
    return travelDesign.wings ? { ...rest, travelDesign: { version: 1, wings: travelDesign.wings } } : rest;
}

export function proposeGait(world: FjordWorld, item: WorldObject, kind: Gait): WorldObject | string {
    const model = enableTravel(world, item, 'Drive');
    return typeof model === 'string' ? model : withGait(model, { kind, tint: item.travelDesign?.gait?.tint });
}

export const travelPairs = { Fly: 'wings', Drive: 'wheels' } as const;
export type TravelControl = keyof typeof travelPairs;

export function enableTravel(world: FjordWorld, item: WorldObject, name: TravelControl) {
    const { horn, lights } = item.abilities ?? defaults;
    return applyRecipe({
        world,
        item,
        recipe: { kind: name === 'Fly' ? 'Fly' : 'Vehicle', speed: item.speed, horn, lights },
        trackId: '',
        destination: ''
    });
}

export function proposeTravel(world: FjordWorld, item: WorldObject, name: TravelControl): WorldObject | string {
    const model = enableTravel(world, item, name);
    const pair = travelPairs[name];
    if (typeof model === 'string' || item.travelDesign?.[pair]) {
        return model;
    }
    const replaceLegs = name === 'Drive' && item.travelDesign?.gait;
    if (!replaceLegs && item.abilities?.enabled.includes(name)) {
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
    if (!wheels && travelDesign?.gait) {
        return { ...rest, travelDesign: { version: 1, gait: travelDesign.gait, ...(wings ? { wings } : {}) } };
    }
    if (wings && wheels) {
        return { ...rest, travelDesign: { version: 1, wings, wheels } };
    }
    if (wings) {
        return { ...rest, travelDesign: { version: 1, wings } };
    }
    return wheels ? { ...rest, travelDesign: { version: 1, wheels } } : rest;
}

export type TravelForm = 'Wings' | 'Wheels';

export function canTransform(item: WorldObject) {
    const enabled = item.abilities?.enabled;
    return !!(item.travelDesign?.wings && item.travelDesign.wheels && enabled?.includes('Drive') &&
        enabled.includes('Fly'));
}

export function wingsAndWheels(item: WorldObject): WorldObject {
    const hybrid = setAbility(setAbility(item, 'Drive', true), 'Fly', true);
    return {
        ...hybrid,
        travelDesign: {
            version: 1,
            wings: item.travelDesign?.wings ?? travelParts.wings,
            wheels: item.travelDesign?.wheels ?? travelParts.wheels
        }
    };
}
