import { requestStorageLock } from '@shared-web/browser/data/request-storage-lock.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import Ajv from 'ajv';

import { isRecipeFile } from '../abilities/recipes/recipe-file.ts';
import type { SwimmerDesign } from '../drawing/swimmer-design.ts';
import type { SwimPoint } from '../play/swimming/swim.ts';
import { landscapes, type Terrain } from '../terrain/landscapes.ts';
import { swimStarter } from '../terrain/starter-terrain.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { record } from '../world/geometry/is-world-shape.ts';
import type { Destination } from '../world/release-creation.ts';
import type { StudioView } from '../world/studio-view.ts';
import { resolveSwimFit, type SwimRecipe } from './prepare-island.ts';
import type { ReleasePosition } from './release-position.tsx';

export interface ParkedSwim {
    readonly candidate?: string;
    readonly target: { readonly world: string; } | { readonly landscape: Terrain['landscape']; };
    readonly recipe: SwimRecipe;
    readonly design: SwimmerDesign | null;
    readonly route: readonly SwimPoint[];
    readonly x: number;
    readonly z: number;
    readonly turns: number;
}

const axis = { type: 'number', minimum: -1000, maximum: 1000 };
const flag = { type: 'boolean' };
const valid = new Ajv({ strict: true }).compile<ParkedSwim>(record({
    target: {
        oneOf: [
            record({ world: { type: 'string', minLength: 1, maxLength: 256 } }),
            record({ landscape: { enum: landscapes } })
        ]
    },
    recipe: { type: 'object' },
    design: {
        anyOf: [
            { type: 'null' },
            record({ flip: flag, rounded: flag, tail: flag, fin: flag, eye: flag }, { useMaterial: flag })
        ]
    },
    route: {
        type: 'array',
        maxItems: 32,
        items: record({ x: axis, z: axis, depth: { type: 'number', minimum: 0, maximum: 32 } })
    },
    x: axis,
    z: axis,
    turns: { type: 'integer', minimum: 0, maximum: 3 }
}, { candidate: { type: 'string', minLength: 1, maxLength: 256 } }));

export interface SwimReturn {
    readonly destination: Destination;
    readonly position: ReleasePosition;
    readonly route: readonly SwimPoint[];
}

export function resumeSwim(view: StudioView, item: WorldObject, saved: ParkedSwim): SwimReturn | undefined {
    const { target, x, z, turns, route } = saved;
    const destination = 'landscape' in target
        ? target.landscape
        : [view.world, ...view.worlds].find((world) => world.id === target.world && !world.game);
    if (!destination) {
        return;
    }
    const terrain = typeof destination === 'string' ? { terrain: swimStarter(destination), objects: [] } : destination;
    const fit = resolveSwimFit(terrain, item, { x, z }) ?? resolveSwimFit(terrain, item);
    if (!fit) {
        return;
    }
    const site = fit.sites.findIndex(({ water }) => water.x === x && water.z === z);
    return { destination, position: { x, z, turns, fit, site }, route };
}

// Store the maker's choices only. World geometry and water clearance are recomputed on return.
export function parkedSwim(key: string, operation: ParkedSwim | null | { readonly read: StudioView; }) {
    return requestStorageLock('fjordfall-swim', async () => {
        const store = await rallar.data.open<ParkedSwim>('swim', {
            dbName: 'fjordfall-swim',
            scope: 'app',
            durability: 'write-through',
            hydrate: 'lazy',
            sync: false
        });
        try {
            if (operation === null) {
                await store.delete(key);
                return;
            }
            const value = 'read' in operation ? await store.get(key) : operation;
            if (!value) {
                return;
            }
            if (
                !valid(value) || value.recipe.kind !== 'Swim' ||
                !isRecipeFile({ format: 'fjordfall-recipe-v1', name: 'Swim', recipe: value.recipe })
            ) {
                throw new Error('Check the saved swim settings.');
            }
            if ('read' in operation) {
                const { world, worlds } = operation.read;
                // An interrupted release can leave the preview even though its fish has arrived.
                if (
                    value.candidate &&
                    [world, ...worlds].some((lake) => lake.objects.some((fish) => fish.id === value.candidate))
                ) {
                    await store.delete(key);
                    return;
                }
            }
            else {
                await store.set(key, value);
            }
            return value;
        }
        finally {
            await store.close();
        }
    });
}
