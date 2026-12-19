import { GRID_SIZE } from '../drawing/extrusion.ts';
import type {
    FjordWorld,
    TravelPart,
    WorldObject
} from '../world/fjord-world.ts';
import { defaults, setAbility } from './ability.ts';
import { applyRecipe } from './recipes/motion-recipe.ts';
import { travelParts } from './travel-parts.ts';

export const rideFeels = ['Light', 'Gentle', 'Bouncy', 'Heavy', 'Sneaky', 'Silly', 'Graceful'] as const;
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

// A saved drawing retains the wheel labels, pivots and clips, not the workshop's joint selections.
export function paintedWheelPair(item: WorldObject) {
    const wheels = item.parts?.filter((part) =>
        (part.name === 'Left wheel' || part.name === 'Right wheel') &&
        part.ability === 'Automatic' && part.axis === 'z' && part.clip?.name === 'Spin'
    );
    if (wheels?.length !== 2) {
        return;
    }
    const [left, right] = wheels.toSorted((a, b) => a.pivot % GRID_SIZE - b.pivot % GRID_SIZE);
    if (
        left.name === 'Left wheel' && right.name === 'Right wheel' && left.pivot % GRID_SIZE < right.pivot % GRID_SIZE
    ) {
        return wheels;
    }
}

export function faceVehicle(item: WorldObject, forward: number): WorldObject {
    const wheels = paintedWheelPair(item);
    if (!wheels || !item.parts) {
        return { ...item, forward };
    }
    const parts = item.parts.map((part) =>
        wheels.includes(part) && part.clip ? { ...part, clip: { ...part.clip, reverse: forward === 3 } } : part
    );
    return { ...item, forward, parts };
}

export function canTransform(item: WorldObject) {
    const enabled = item.abilities?.enabled;
    if (!item.travelDesign?.wings || !enabled?.includes('Drive') || !enabled.includes('Fly')) {
        return false;
    }
    return !!item.travelDesign.wheels || !!paintedWheelPair(item);
}

export function wingsAndWheels(item: WorldObject): WorldObject {
    const hybrid = setAbility(setAbility(item, 'Drive', true), 'Fly', true);
    const wheels = item.travelDesign?.wheels ?? (paintedWheelPair(item) ? undefined : travelParts.wheels);
    return {
        ...hybrid,
        travelDesign: {
            version: 1,
            wings: item.travelDesign?.wings ?? travelParts.wings,
            ...(wheels ? { wheels } : {})
        }
    };
}
