import { controlsMotion, setAbility } from '../abilities/ability.ts';
import { copyWorld } from '../library/copy-world.ts';
import { PlayObject } from '../play/play-space.ts';
import { findSpot, type Surface } from './find-spot.ts';
import { createWorld, type FjordWorld, type GroundPoint, type WorldObject } from './fjord-world.ts';
import { validateWorld } from './world-file.ts';
export const launchTypes = ['Bird', 'Vehicle', 'Boat', 'Companion', 'Building'] as const;
export type LaunchKind = typeof launchTypes[number];
export const launches = {
    Bird: {
        ability: 'Fly',
        surface: 'Air',
        action: 'Take flight',
        hint: 'Start in the air. Steer and descend to land.'
    },
    Vehicle: {
        ability: 'Drive',
        surface: 'Road',
        action: 'Start driving',
        hint: 'Start behind the wheel. Steer and accelerate.'
    },
    Boat: { ability: 'Float', surface: 'Water', action: 'Set sail', hint: 'Start aboard. Steer across open water.' },
    Companion: {
        ability: 'Follow',
        surface: 'Land',
        action: 'Meet companion',
        hint: 'Walk away and your companion follows.'
    },
    Building: {
        ability: undefined,
        surface: 'Land',
        action: 'Visit building',
        hint: 'Start on foot facing your building.'
    }
} as const;
export interface Launch {
    readonly world: FjordWorld;
    readonly item: WorldObject;
    readonly kind: LaunchKind;
    readonly surface: Surface;
}
interface LaunchInput {
    readonly source: WorldObject;
    readonly destination: FjordWorld;
    readonly kind: LaunchKind;
    readonly nextId: () => string;
}
function trial(destination: FjordWorld, launch: Omit<Launch, 'world'>): Launch | string {
    const world = { ...destination, objects: [...destination.objects, launch.item] };
    return validateWorld(world)[0] ?? { ...launch, world };
}
export function prepareLaunch({ source, destination, kind, nextId }: LaunchInput): Launch | string {
    if (destination.game) {
        return 'Choose a world without an active game.';
    }
    if (source.parts?.some((part) => part.hidden) && new PlayObject(source).broken) {
        return 'Show at least one hidden part before launching.';
    }
    const { ability } = launches[kind];
    if (
        source.swim ||
        source.behavior && !(kind === 'Companion' && source.behavior.kind === 'Follow' && !source.behavior.target)
    ) {
        return 'Remove the current movement behaviour first.';
    }
    const conflict = source.abilities?.enabled.find((name) =>
        name !== ability &&
        (controlsMotion(name) || name === 'Move' || name === 'Follow' || name === 'Pick up' || name === 'Spin')
    );
    if (conflict) {
        return 'Remove ' + conflict + ' first to launch as ' + kind + '.';
    }
    const copy = copyWorld({ ...createWorld(destination.id), objects: [source] }, new Map(), nextId);
    if (!copy.right) {
        return copy.left!;
    }
    const model = copy.right.objects[0];
    const active = ability ? setAbility(model, ability, true) : model;
    const pending = kind === 'Bird' && active.abilities && !source.abilities?.enabled.includes('Fly')
        ? { ...active, abilities: { ...active.abilities, horn: false, lights: false } }
        : active;
    let surface: Surface = launches[kind].surface;
    let item = findSpot(destination, { pending, clearAhead: kind === 'Boat' ? 4 : 0 }, surface);
    if (typeof item === 'string' && kind === 'Vehicle') {
        surface = 'Land';
        item = findSpot(destination, { pending }, surface);
    }
    if (typeof item === 'string') {
        return item;
    }
    return trial(destination, { item, kind, surface });
}
export function adjustLaunch(previous: Launch, position: GroundPoint & { turns: number; }): Launch | string {
    const { world, kind, surface } = previous;
    const destination = { ...world, objects: world.objects.filter((o) => o.id !== previous.item.id) };
    const pending = { ...previous.item, x: position.x, z: position.z, turns: position.turns };
    const turning = previous.item.turns !== pending.turns && pending.x === previous.item.x &&
        pending.z === previous.item.z;
    const item = findSpot(destination, { pending, exact: !turning, clearAhead: kind === 'Boat' ? 4 : 0 }, surface);
    if (typeof item === 'string') {
        return item;
    }
    return trial(destination, { item, kind, surface });
}
