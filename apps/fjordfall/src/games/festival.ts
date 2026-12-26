import { defaults, setAbility } from '../abilities/ability.ts';
import { createTrout } from '../drawing/create-trout.ts';
import { createShellFactory } from '../library/village/create-shell-factory.ts';
import { song } from '../rules/tunes.ts';
import { createTerrain } from '../terrain/landscapes.ts';
import { createObject, createWorld, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import { miniatureCopy } from '../world/miniature-copy.ts';
import { instantiate } from './templates.ts';

export const festivalTrout: WorldObject = {
    ...createObject(createWorld('sample'), 'trout', { x: 0, z: 0 }),
    name: 'Trout',
    sketch: createTrout()
};
export const events = [
    'Creature Show',
    'Great Flying Parade',
    'Impossible Race',
    'Delivery Challenge',
    'Wonderful Machine',
    'Night of Lights',
    'Grand Exhibition'
] as const;
export interface Festival {
    readonly event: typeof events[number];
    readonly quiet?: boolean;
    readonly width: number;
    readonly offset?: number;
    readonly power?: 'Drive' | 'Fly' | 'Auto';
    readonly art: readonly WorldObject[];
}

function parade(item: WorldObject, width: number, index: number): WorldObject {
    const z = 5 - index * 3;
    return {
        ...item,
        z,
        height: 1.5 + index * .5,
        speed: 3,
        solid: false,
        abilities: {
            ...defaults,
            enabled: ['Move'],
            route: [
                { x: width, z },
                { x: 0, z: z - 2 },
                { x: -width, z },
                { x: 0, z }
            ]
        }
    };
}

export function festivalWorld(
    { id, event, width, art, quiet = true, offset = 0, power = 'Drive' }: Festival & { readonly id: string; }
): FjordWorld {
    const world = { ...createWorld(id), name: event };
    if (event === 'Wonderful Machine') {
        const factory = createShellFactory(world);
        if (typeof factory !== 'string') {
            return factory;
        }
        // A fixed empty cove should always have free land for a demonstration.
        throw new Error(factory);
    }
    const course = event === 'Impossible Race' || event === 'Delivery Challenge';
    const objects = (course ? art.slice(0, 1) : art).map((source, index) => {
        const base = createObject(world, 'exhibit-' + index, { x: (index - (art.length - 1) / 2) * 2, z: 5 });
        const { item } = miniatureCopy({ ...base, name: source.name }, source);
        return event === 'Great Flying Parade' ? parade(item, width, index) : item;
    });
    if (event === 'Night of Lights') {
        return nightWorld(world, objects, quiet);
    }
    if (course) {
        const delivery = event === 'Delivery Challenge';
        const track = instantiate(world, delivery ? 'Delivery' : 'Race');
        const markers = track.objects.map((item, i) => ({
            ...item,
            z: item.z - 3,
            x: (delivery ? [0, 0, offset] : [offset, -offset, 0])[i]
        }));
        const base = { ...objects[0], id: 'ride', x: 0, z: 7, height: power === 'Fly' ? .25 : 0, speed: 6 };
        const ride: WorldObject = power === 'Auto'
            ? {
                ...base,
                abilities: {
                    ...defaults,
                    enabled: ['Move'],
                    rideable: true,
                    route: markers.map(({ x, z }) => ({ x, z }))
                }
            }
            : setAbility(base, power, true);
        return { ...track, objects: [ride, ...markers], game: { ...track.game!, seconds: 0, quest: true } };
    }
    return { ...world, objects };
}

function nightWorld(world: FjordWorld, objects: readonly WorldObject[], quiet: boolean): FjordWorld {
    return {
        ...world,
        terrain: { ...createTerrain('Blank world', 256, 174), night: true },
        objects: objects.map((item, index) => ({
            ...item,
            x: [0, -2, 2][index],
            z: 7.6,
            light: ['#ffbf52', '#8df8ff', '#ff99ca'][index],
            rules: [{
                id: 'lights',
                trigger: 'Interact',
                actions: [
                    ...objects.map((other) => ({
                        kind: 'Light up' as const,
                        target: other === item ? 'self' : other.id
                    })),
                    ...quiet
                        ? []
                        : [{
                            kind: 'Play sound' as const,
                            target: 'self',
                            sound: [song(['C', 'D', 'E']), song(['G', 'E', 'C']), song(['D', 'G', 'A'])][index]
                        }]
                ]
            }]
        }))
    };
}
