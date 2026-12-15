import type { MotionRecipe } from '../abilities/motion-recipe.ts';
import { copyWorld } from '../library/copy-world.ts';
import {
    swimClearance,
    type Swimming,
    type SwimPoint
} from '../play/swim.ts';
import { swimStarter } from '../terrain/starter-terrain.ts';
import { lagoonSites } from '../terrain/swimming-water.ts';
import {
    createWorld,
    projectName,
    type FjordWorld,
    type GroundPoint,
    type WorldObject
} from '../world/fjord-world.ts';
import { placementSizes } from '../world/placement-sizes.ts';
import type { Destination } from '../world/release-creation.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import type { ReleasePosition } from './release-position.tsx';

export type SwimRecipe = Extract<MotionRecipe, { kind: 'Swim'; }>;

export interface SwimFit {
    readonly sites: readonly { readonly water: GroundPoint; }[];
    readonly scale: number;
}

interface IslandInput {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly selected?: SwimFit;
}

interface TrialInput {
    readonly prepared: ReturnType<typeof prepareIsland>;
    readonly recipe: SwimRecipe;
    readonly route: readonly SwimPoint[];
    readonly history: readonly ReleasePosition[];
}

export function releaseDestinations(worlds: readonly FjordWorld[], current: FjordWorld, allowCurrent: boolean) {
    const saved = worlds.filter((slot) => slot.terrain && !slot.game && slot.id !== current.id);
    if (allowCurrent && current.terrain && !current.game) {
        return [current, ...saved];
    }
    return saved;
}

export function releaseSites(world: Pick<FjordWorld, 'terrain' | 'objects'>, item: WorldObject, near?: GroundPoint) {
    const occupied = world.objects.map((other) => ({ x: other.x, z: other.z, radius: swimClearance(other).radius }));
    return world.terrain ? lagoonSites(world.terrain, { ...swimClearance(item), near }, occupied) : [];
}

export function resolveSwimFit(
    world: Pick<FjordWorld, 'terrain' | 'objects'>,
    item: WorldObject,
    near?: GroundPoint
): SwimFit | undefined {
    const original = item.scale ?? 1;
    const smaller = placementSizes.filter((size) => size < original).reverse();
    for (const scale of [original, ...smaller]) {
        const sites = releaseSites(world, { ...item, scale }, near);
        if (sites.length) {
            return { scale, sites };
        }
    }
}

function resolveIsland(destination: Destination | 'Preview', item: WorldObject, selected: SwimFit | undefined) {
    if (typeof destination !== 'string') {
        return { terrain: destination.terrain, fit: selected ?? resolveSwimFit(destination, item) };
    }
    const choices = destination === 'Preview' ? ['Archipelago', 'Sky Islands'] as const : [destination];
    for (const name of choices) {
        const terrain = swimStarter(name);
        const fit = selected ?? resolveSwimFit({ terrain, objects: [] }, item);
        if (fit) {
            return { terrain, fit };
        }
    }
}

export function prepareIsland({ studio, item, selected }: IslandInput, destination: Destination | 'Preview') {
    const result = resolveIsland(destination, item, selected);
    if (!result?.terrain || !result.fit?.sites.length) {
        return { error: 'No clear water for this swimmer. Go back and choose another world.' };
    }
    const { terrain, fit } = result;
    const source = { ...createWorld(studio.snapshot().world.id), objects: [item] };
    const copy = copyWorld(source, new Map(), () => studio.nextId());
    if (!copy.right) {
        return { error: copy.left };
    }
    const smaller = fit.scale < (item.scale ?? 1);
    const fish = {
        ...copy.right.objects[0],
        ...fit.sites[0].water,
        ...(smaller ? { scale: fit.scale } : {}),
        solid: false
    };
    return {
        fit,
        size: smaller ? fit.scale * 100 + '%' : undefined,
        island: typeof destination === 'string'
            ? { ...copy.right, terrain, name: projectName(terrain.landscape, studio.snapshot().worlds), objects: [] }
            : destination,
        fish
    };
}

export function swimTrial({ prepared, recipe, route, history }: TrialInput) {
    if (!prepared.island) {
        return;
    }
    const { personality, schedule, radius, speed, nearby } = recipe;
    const swim: Swimming = {
        mode: route.length ? 'Follow path' : nearby ? 'Stay nearby' : 'Free swim',
        personality,
        ...(schedule ? { schedule } : {}),
        radius,
        route
    };
    const positions = history.length
        ? history
        : [{ ...prepared.fit.sites[0].water, site: 0, turns: prepared.fish.turns, fit: prepared.fit }];
    const { x, z, turns } = positions.at(-1)!;
    const fish = { ...prepared.fish, x, z, turns, speed, swim };
    const world = { ...prepared.island, objects: [...prepared.island.objects, fish] };
    return { history: positions, fish, world, size: prepared.size, issue: validateWorld(world)[0] };
}
