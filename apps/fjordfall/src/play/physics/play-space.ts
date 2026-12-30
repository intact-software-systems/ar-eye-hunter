import { BLOCK_SIZE, GRID_SIZE } from '../../drawing/extrusion.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { supportedTravel, type VehicleTravel } from '../../terrain/travel-surface.ts';
import { supportAt } from '../../terrain/voxel-world.ts';
import { overlaps, type Footprint } from '../../world/geometry/footprint.ts';
import type { RainbowBridge } from '../effects/rainbow-bridge.ts';
import type { Participant } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';
import { supportedDeck, type walkingDeck } from '../village/village-walk.ts';
import {
    intersects,
    overlapsHeight,
    overlapsWalker
} from './collision.ts';
import type { FallenBranch } from './fallen-branch.ts';
import type { MachineTrial } from './machine-trial.ts';
import { resolveObstacle, type ObstructedInput } from './resolve-obstacle.ts';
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

export function obstructed(input: ObstructedInput) {
    return resolveObstacle(input) !== undefined;
}

export function entryIssue(target: PlayObject, space: PlaySpace) {
    if (target.item.abilities?.rideable && target.riderBlocked(target.box, space)) {
        return 'No room above the platform. Wait for a clear spot.';
    }
    if (target.open) {
        return 'Close ' + target.item.name + ' before driving.';
    }
    if (blocksTransition(target, space)) {
        return 'Ask others to move clear of ' + target.item.name + '.';
    }
}

export function dropFloor(target: PlayObject, space: PlaySpace, feet: number) {
    const floor = space.terrain
        ? supportAt({ world: space.terrain, point: target.box, feet, diving: space.diving })
        : 0;
    const spaceWithout = { ...space, floor, objects: space.objects.filter((other) => other !== target) };
    const drop = { altitude: 0, height: target.bounds.height, diving: space.diving };
    if (floor === undefined || blocked(target.box, spaceWithout, drop)) {
        return;
    }
    return floor;
}
