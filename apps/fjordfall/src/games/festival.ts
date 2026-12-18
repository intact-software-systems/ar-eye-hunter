import { defaults } from '../abilities/ability.ts';
import { createTrout } from '../drawing/create-trout.ts';
import { createObject, createWorld, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import { miniatureCopy } from '../world/miniature-copy.ts';

export const festivalTrout: WorldObject = {
    ...createObject(createWorld('sample'), 'trout', { x: 0, z: 0 }),
    name: 'Trout',
    sketch: createTrout()
};
export const events = ['Creature Show', 'Great Flying Parade'] as const;
export interface Festival {
    readonly event: typeof events[number];
    readonly width: number;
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

export function festivalWorld({ id, event, width, art }: Festival & { readonly id: string; }): FjordWorld {
    const world = { ...createWorld(id), name: event };
    const objects = art.map((source, index) => {
        const base = createObject(world, 'exhibit-' + index, { x: (index - (art.length - 1) / 2) * 2, z: 5 });
        const { item } = miniatureCopy({ ...base, name: source.name }, source);
        return event === 'Great Flying Parade' ? parade(item, width, index) : item;
    });
    return { ...world, objects };
}
