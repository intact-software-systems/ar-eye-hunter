import {
    controlsMotion,
    isTravelControl,
    setAbility
} from '../../abilities/ability.ts';
import { copyWorld } from '../../library/placement/copy-world.ts';
import { followingCompanion, type CompanionMovement } from '../../play/companions/travelling-companion.ts';
import { PlayObject } from '../../play/play-object.ts';
import { inside } from '../../terrain/voxel-world.ts';
import {
    createWorld,
    nameLaunchCopy,
    type FjordWorld,
    type GroundPoint,
    type WorldObject
} from '../fjord-world.ts';
import { validateWorld } from '../world-file.ts';
import { findSpot, type Surface } from './find-spot.ts';

export const launchMapRadius = 4;
export const launchTypes = ['Bird', 'Vehicle', 'Boat', 'Companion', 'Building'] as const;
export type LaunchKind = typeof launchTypes[number];
export const launches = {
    Bird: {
        ability: 'Fly',
        surface: 'Air',
        action: 'Take flight',
        hint: 'Fly a copy. Steer and descend to land.'
    },
    Vehicle: {
        ability: 'Drive',
        surface: 'Road',
        action: 'Start driving',
        hint: 'Drive a copy. Steer and accelerate.'
    },
    Boat: { ability: 'Float', surface: 'Water', action: 'Set sail', hint: 'Sail a copy across open water.' },
    Companion: {
        ability: 'Follow',
        surface: 'Land',
        action: 'Meet companion',
        hint: 'Meet a copy that follows you in this world only.'
    },
    Building: {
        ability: undefined,
        surface: 'Land',
        action: 'Visit building',
        hint: 'Visit a copy of your building on foot.'
    }
} as const;

interface LaunchCopy {
    readonly companion?: CompanionMovement;
    readonly destination: FjordWorld;
    readonly item: WorldObject;
    readonly kind: LaunchKind;
}

export interface LaunchSearch extends LaunchCopy {
    readonly issue: string;
}

export interface Launch extends LaunchCopy {
    readonly world: FjordWorld;
    readonly surface: Surface;
}

interface DestinationCopy {
    /** Omit for an explicitly named companion, even when its name matches the workshop default. */
    readonly origin?: FjordWorld;
    readonly source: WorldObject;
    readonly destination: FjordWorld;
    readonly nextId: () => string;
}

interface LaunchInput extends DestinationCopy {
    readonly kind: LaunchKind;
    readonly companion?: CompanionMovement;
}

function copyForDestination({ source, origin, destination, nextId }: DestinationCopy) {
    if (destination.game) {
        return 'Choose a world without an active game.';
    }
    if (source.parts?.some((part) => part.hidden) && new PlayObject(source).broken) {
        return 'Show at least one hidden part before launching.';
    }
    const copy = copyWorld({ ...createWorld(destination.id), objects: [source] }, new Map(), nextId);
    if (!copy.right) {
        return copy.left!;
    }
    return nameLaunchCopy(copy.right.objects[0], origin, destination);
}

export function prepareWaterPlacement(input: DestinationCopy & { readonly gridSnap: boolean; }): Launch | string {
    const pending = copyForDestination(input);
    if (typeof pending === 'string') {
        return pending;
    }
    const { destination, gridSnap } = input;
    const boat = pending.abilities?.enabled.includes('Float');
    const item = findSpot(destination, { pending, gridSnap, clearAhead: boat ? 4 : 0 }, 'Water');
    if (typeof item === 'string') {
        return item;
    }
    return trial({ destination, item, kind: boat ? 'Boat' : 'Building', surface: 'Water' });
}

export function prepareLaunch(input: LaunchInput): Launch | LaunchSearch | string {
    const { source, destination, kind, companion } = input;
    const { ability } = launches[kind];
    if (
        source.swim ||
        source.behavior && !(kind === 'Companion' && source.behavior.kind === 'Follow' && !source.behavior.target)
    ) {
        return 'Remove the current movement behaviour first.';
    }
    const conflict = source.abilities?.enabled.find((name) =>
        name !== ability && !(isTravelControl(ability) && isTravelControl(name)) &&
        (controlsMotion(name) || ['Move', 'Follow', 'Pick up', 'Spin'].includes(name))
    );
    if (conflict) {
        return 'Remove ' + conflict + ' first to launch as ' + kind + '.';
    }

    const model = copyForDestination(input);
    if (typeof model === 'string') {
        return model;
    }
    const active = ability ? setAbility(model, ability, true) : model;
    const pending = kind === 'Bird' && active.abilities && !source.abilities?.enabled.some(isTravelControl)
        ? { ...active, abilities: { ...active.abilities, horn: false, lights: false } }
        : active;

    const copyToPlace = { destination, kind, item: pending, companion };
    const result = findLaunchSpot(copyToPlace, {
        preferredSpacing: ['Vehicle', 'Bird'].includes(kind) ? 5 : undefined
    });
    if (typeof result === 'string') {
        return destination.terrain ? { ...copyToPlace, issue: result } : result;
    }
    return trial(result);
}

export function launchNear(copy: LaunchCopy, point: GroundPoint): Launch | string {
    const { destination, item } = copy;
    if (!destination.terrain || !inside(destination.terrain, point.x, point.z)) {
        return 'Choose a point on the map.';
    }
    const result = findLaunchSpot({ ...copy, item: { ...item, x: point.x, z: point.z } }, { radius: launchMapRadius });
    return typeof result === 'string' ? result : trial(result);
}

function findLaunchSpot(
    { destination, kind, item: pending, companion }: LaunchCopy,
    search: { readonly radius?: number; readonly preferredSpacing?: number; }
): Omit<Launch, 'world'> | string {
    const { radius } = search;
    if (companion === 'Swim') {
        const water = findSwimmingHome(destination, pending, { radius });
        if (typeof water !== 'string') {
            return { destination, kind, companion, item: water, surface: 'Water' };
        }
    }
    const surface = launches[kind].surface;
    const item = findSpot(destination, { pending, ...search, clearAhead: kind === 'Boat' ? 4 : 0 }, surface);
    if (kind !== 'Vehicle' || (radius === undefined && typeof item !== 'string')) {
        return typeof item === 'string' ? item : { destination, kind, item, surface, companion };
    }
    const land = findSpot(destination, { pending, ...search }, 'Land');
    const distance = (spot: GroundPoint) => Math.hypot(spot.x - pending.x, spot.z - pending.z);
    if (typeof land !== 'string' && (typeof item === 'string' || distance(land) < distance(item))) {
        return { destination, kind, item: land, surface: 'Land' };
    }
    return typeof item === 'string'
        ? 'No clear road or land nearby. Try another area.'
        : { destination, kind, item, surface, companion };
}

function findSwimmingHome(
    destination: FjordWorld,
    pending: WorldObject,
    search: { readonly radius: number | undefined; readonly exact?: boolean; }
) {
    // Check the swimmer's turning clearance. Only its resting drawing belongs in the saved world.
    const swimmer = followingCompanion(pending, 'Swim');
    const spot = findSpot(destination, { pending: swimmer, ...search }, 'Water');
    return typeof spot === 'string' ? spot : { ...pending, x: spot.x, z: spot.z, height: spot.height };
}

function trial(launch: Omit<Launch, 'world'>): Launch | string {
    const { destination, item } = launch;
    const world = { ...destination, objects: [...destination.objects, item] };
    return validateWorld(world)[0] ?? { ...launch, world };
}

export function adjustLaunch(previous: Launch, position: GroundPoint & { turns: number; }): Launch | string {
    const { destination, kind, surface, companion } = previous;
    const pending = { ...previous.item, x: position.x, z: position.z, turns: position.turns };
    const turning = previous.item.turns !== pending.turns && pending.x === previous.item.x &&
        pending.z === previous.item.z;
    const radius = destination.terrain ? launchMapRadius : undefined;
    const item = companion === 'Swim' && surface === 'Water'
        ? findSwimmingHome(destination, pending, { radius, exact: !turning })
        : findSpot(
            destination,
            { pending, exact: !turning, radius, clearAhead: kind === 'Boat' ? 4 : 0 },
            surface
        );
    if (typeof item === 'string') {
        return item;
    }
    return trial({ destination, item, kind, surface, companion });
}
