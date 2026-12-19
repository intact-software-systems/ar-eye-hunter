import { BLOCK_SIZE, GRID_SIZE } from '../../drawing/extrusion.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { supportedTravel, type VehicleTravel } from '../../terrain/travel-surface.ts';
import { overlaps, type Footprint } from '../../world/geometry/footprint.ts';
import type { Participant } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';
import type { RainbowBridge } from '../rainbow-bridge.ts';
import { supportedDeck, type walkingDeck } from '../village-walk.ts';
import {
    intersects,
    overlapsHeight,
    overlapsWalker,
    radius
} from './collision.ts';
import { fallenBranch, type FallenBranch } from './fallen-branch.ts';
import type { MachineTrial } from './machine-trial.ts';
import type { ShellFactory } from './shell-factory.ts';

export const gateLift = GRID_SIZE * BLOCK_SIZE + 1;

export interface PlaySpace {
    readonly walkingDeck?: ReturnType<typeof walkingDeck>;
    readonly branch?: FallenBranch;
    readonly machineTrial?: MachineTrial;
    readonly factory?: ShellFactory;
    readonly rainbowBridge?: RainbowBridge;
    readonly walkingFrom?: Footprint;
    readonly inventions?: boolean;
    readonly diving?: boolean;
    readonly adventure?: boolean;
    readonly terrain?: Terrain;
    readonly floor?: number;
    readonly objects: readonly PlayObject[];
    readonly walkers: readonly (Footprint & { readonly elevation: number; })[];
    readonly altitude?: number;
    readonly occupied: ReadonlySet<PlayObject>;
}

export function computePlaySpace(
    objects: readonly PlayObject[],
    players: Iterable<Participant>,
    exclude?: Participant
): PlaySpace {
    const walkers = [];
    const occupied = new Set<PlayObject>();
    for (const player of players) {
        if (player === exclude || player.spectating) {
            continue;
        }
        if (player.driver) {
            occupied.add(player.driver);
        }
        else {
            walkers.push({ ...player.pedestrian, elevation: player.floor + player.altitude });
        }
    }
    const obstacles = exclude?.driver ? objects.filter((object) => object !== exclude.driver) : objects;
    return { objects: obstacles, occupied, walkers, altitude: exclude?.altitude };
}

export function blocksTransition(target: PlayObject, space: PlaySpace, opening = false) {
    const height = target.bounds.height;
    const base = target.baseElevation + target.bounds.y - height / 2;
    const destination = opening ? base + gateLift : base;
    if (
        space.walkers.some((point) =>
            intersects(point, target.box, true) &&
            ((opening && space.walkingDeck?.body === target && Math.abs(point.elevation - base - height) < .001) ||
                overlapsWalker(point, base, height) || overlapsWalker(point, destination, height))
        )
    ) {
        return true;
    }
    return space.objects.some((other) => {
        if (other === target || other.broken || !overlaps(other.box, target.box)) {
            return false;
        }
        return (space.occupied.has(other) || (target.item.id === 'lift-span' && !target.item.solid)) &&
                overlapsHeight(other, base, height) ||
            (opening || target.open) && overlapsHeight(other, destination, height);
    });
}

export function blocked(
    body: Footprint,
    space: PlaySpace,
    travel: false | VehicleTravel
) {
    return resolveBlocker(body, space, travel) !== undefined;
}

export function resolveBlocker(body: Footprint, space: PlaySpace, travel: false | VehicleTravel) {
    const driving = !!travel;
    const altitude = typeof travel === 'boolean' ? space.altitude ?? 0 : travel.altitude;
    const height = typeof travel === 'boolean' ? 1.8 : travel.height;
    const feet = travel && travel.bottom !== undefined ? travel.bottom : (space.floor ?? 0) + altitude;
    if (
        !travel &&
        space.objects.some((o) =>
            (o === space.walkingDeck?.body || (o.item.id === 'lift-span' && !o.item.solid)) && o.open &&
            intersects(body, o.box, true)
        )
    ) {
        return 'open bridge';
    }
    const deck = !travel && space.walkingFrom && supportedDeck(body, space.walkingDeck);
    if (deck && !space.occupied.has(deck.body)) {
        return resolveObstacle({ body, space, feet: Math.max(feet, deck.top), height, driving, platform: deck.body });
    }
    if (!supportedTravel(body, space, travel)) {
        return 'terrain';
    }
    return resolveObstacle({ body, space, feet, height, driving });
}

interface ObstructedInput {
    readonly body: Footprint;
    readonly space: PlaySpace;
    readonly feet: number;
    readonly height: number;
    readonly driving: boolean;
    readonly platform?: PlayObject;
}
export function obstructed(input: ObstructedInput) {
    return resolveObstacle(input) !== undefined;
}

function resolveObstacle({ body, space, feet, height, driving, platform }: ObstructedInput) {
    if (space.branch && space.branch.lift < 1 && feet < .85 && intersects(body, fallenBranch, !driving)) {
        return 'a fallen branch';
    }
    function meetsPlayer(point: Footprint, elevation: number) {
        return overlapsWalker({ elevation }, feet, height) &&
            (driving ? intersects(point, body, true) : Math.hypot(body.x - point.x, body.z - point.z) < 2 * radius);
    }
    for (const walker of space.walkers) {
        if (meetsPlayer(walker, walker.elevation)) {
            return 'a player';
        }
    }
    for (const object of space.objects) {
        if (
            object === platform || object.open || object.broken || object.heldBy ||
            (object.carrier && !object.grip && object.carrier.load !== object)
        ) {
            continue;
        }
        const occupied = space.occupied.has(object);
        if (occupied && object.item.abilities?.rideable && meetsPlayer(object.box, object.deck)) {
            return 'a rider';
        }
        if (
            (object.item.solid || occupied) && overlapsHeight(object, feet, height) &&
            intersects(body, object.box, !driving)
        ) {
            return object.item.name;
        }
    }
    return undefined;
}
