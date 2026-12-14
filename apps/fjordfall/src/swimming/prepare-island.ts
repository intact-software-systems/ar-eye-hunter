import type { MotionRecipe } from '../abilities/motion-recipe.ts';
import { copyWorld } from '../library/copy-world.ts';
import { swimClearance, type Swimming, type SwimPoint } from '../play/swim.ts';
import { swimStarter } from '../terrain/starter-terrain.ts';
import { lagoonSites } from '../terrain/swimming-water.ts';
import { createWorld, projectName, type FjordWorld, type GroundPoint, type WorldObject } from '../world/fjord-world.ts';
import type { Destination } from '../world/release-creation.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import type { ReleasePosition } from './release-position.tsx';

export type SwimRecipe = Extract<MotionRecipe, { kind: 'Swim'; }>;

export function releaseDestinations(worlds: readonly FjordWorld[], current: FjordWorld, allowCurrent: boolean) {
    const saved = worlds.filter((slot) => slot.terrain && !slot.game && slot.id !== current.id);
    if (allowCurrent && current.terrain && !current.game) {
        return [current, ...saved];
    }
    return saved;
}

export function releaseSites(world: FjordWorld, item: WorldObject, near?: GroundPoint) {
    const occupied = world.objects.map((other) => ({ x: other.x, z: other.z, radius: swimClearance(other).radius }));
    return world.terrain ? lagoonSites(world.terrain, { ...swimClearance(item), near }, occupied) : [];
}

interface IslandInput {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly sites?: readonly { readonly water: GroundPoint; }[];
}

export function prepareIsland({ studio, item, sites: selected }: IslandInput, destination: Destination) {
    const terrain = typeof destination === 'string'
        ? swimStarter(destination)
        : destination.terrain;
    if (!terrain) {
        return { error: 'Choose a landscape with water.' };
    }
    const sites = selected ?? (typeof destination === 'string'
        ? lagoonSites(terrain, swimClearance(item))
        : releaseSites(destination, item));
    if (!sites.length) {
        return { error: 'This creation needs deeper water. Try a smaller shape.' };
    }
    const source = { ...createWorld(studio.snapshot().world.id), objects: [item] };
    const copy = copyWorld(source, new Map(), () => studio.nextId());
    if (!copy.right) {
        return { error: copy.left };
    }
    const fish = { ...copy.right.objects[0], ...sites[0].water, solid: false };
    return {
        sites,
        island: typeof destination === 'string'
            ? { ...copy.right, terrain, name: projectName(destination, studio.snapshot().worlds), objects: [] }
            : destination,
        fish
    };
}
interface TrialInput {
    readonly prepared: ReturnType<typeof prepareIsland>;
    readonly recipe: SwimRecipe;
    readonly route: readonly SwimPoint[];
    readonly history: readonly ReleasePosition[];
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
        : [{ ...prepared.sites[0].water, site: 0, turns: prepared.fish.turns, sites: prepared.sites }];
    const { x, z, turns } = positions.at(-1)!;
    const fish = { ...prepared.fish, x, z, turns, speed, swim };
    const world = { ...prepared.island, objects: [...prepared.island.objects, fish] };
    return { history: positions, fish, world, issue: validateWorld(world)[0] };
}
