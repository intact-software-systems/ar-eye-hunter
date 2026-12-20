import type { MotionRecipe } from '../abilities/recipes/motion-recipe.ts';
import { copyWorld } from '../library/placement/copy-world.ts';
import { type Swimming, type SwimPoint } from '../play/swimming/swim.ts';
import { swimClearance } from '../play/swimming/swimming-space.ts';
import { lagoonSites } from '../terrain/lagoon-sites.ts';
import { swimStarter } from '../terrain/starter-terrain.ts';
import { type SwimClearance } from '../terrain/swimming-water.ts';
import {
    createWorld,
    nameLaunchCopy,
    projectName,
    type FjordWorld,
    type GroundPoint,
    type WorldObject
} from '../world/fjord-world.ts';
import { placementSizes } from '../world/placement/placement-sizes.ts';
import type { Destination } from '../world/release-creation.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { releaseArea } from './release-area.ts';
import type { ReleasePosition } from './release-position.tsx';

export type SwimRecipe = Extract<MotionRecipe, { kind: 'Swim'; }>;

export interface SwimFit {
    readonly sites: readonly { readonly water: GroundPoint; }[];
    readonly scale: number;
    // Repeat swimmers use fixed sites and size. Workshop copies can be refitted in the chosen area.
    readonly search?: SwimClearance & { readonly scale: number; readonly near?: GroundPoint; };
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
            return { scale, sites, search: { ...swimClearance(item), scale: original, near } };
        }
    }
}

interface IslandFit {
    readonly terrain: FjordWorld['terrain'];
    readonly fit: SwimFit | undefined;
}
function resolveIsland(
    destination: Destination | 'Preview',
    item: WorldObject,
    selected: SwimFit | undefined
): IslandFit | undefined {
    function fitFor(world: Pick<FjordWorld, 'terrain' | 'objects'>) {
        const search = selected?.search;
        if (search) {
            const { radius, height } = swimClearance(item);
            if (search.scale !== (item.scale ?? 1) || search.radius !== radius || search.height !== height) {
                return resolveSwimFit(world, item, search.near);
            }
        }
        return selected ?? resolveSwimFit(world, item);
    }
    if (typeof destination !== 'string') {
        return { terrain: destination.terrain, fit: fitFor(destination) };
    }
    const choices = destination === 'Preview' ? ['Archipelago', 'Sky Islands'] as const : [destination];
    for (const name of choices) {
        const terrain = swimStarter(name);
        const fit = fitFor({ terrain, objects: [] });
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
    const { world, worlds } = studio.snapshot();
    const source = { ...createWorld(world.id), objects: [item] };
    const copy = copyWorld(source, new Map(), () => studio.nextId());
    if (!copy.right) {
        return { error: copy.left };
    }
    const smaller = fit.scale < (item.scale ?? 1);
    const [drawing] = copy.right.objects;
    const fish = {
        ...(typeof destination === 'string' ? drawing : nameLaunchCopy(drawing, world, destination)),
        ...fit.sites[0].water,
        ...(smaller ? { scale: fit.scale } : {}),
        solid: false
    };
    return {
        fit,
        size: smaller ? fit.scale * 100 + '%' : undefined,
        island: typeof destination === 'string'
            ? {
                ...copy.right,
                terrain,
                name: projectName(destination === 'Blank world' ? 'My pond' : terrain.landscape, worlds),
                objects: []
            }
            : destination,
        fish
    };
}

function releaseHistory(history: readonly ReleasePosition[], fit: SwimFit, turns: number) {
    const current = history.at(-1);
    if (!current) {
        return [{ ...fit.sites[0].water, site: 0, turns, fit }];
    }
    if (current.fit === fit) {
        return history;
    }
    const site = fit.sites.findIndex(({ water }) => water.x === current.x && water.z === current.z);
    return [...history.slice(0, -1), { ...current, site, fit }];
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
    const positions = releaseHistory(history, prepared.fit, prepared.fish.turns);
    const { x, z, turns, site } = positions.at(-1)!;
    const fish = { ...prepared.fish, x, z, turns, speed, swim };
    const world = { ...prepared.island, objects: [...prepared.island.objects, fish] };
    const spotIssue = site < 0 ? releaseArea(world)(fish).issue : undefined;
    return { history: positions, fish, world, size: prepared.size, issue: spotIssue ?? validateWorld(world)[0] };
}
