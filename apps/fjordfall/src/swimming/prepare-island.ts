import { copyWorld } from '../library/copy-world.ts';
import { swimClearance } from '../play/swim.ts';
import type { Terrain } from '../terrain/landscapes.ts';
import { swimStarter } from '../terrain/starter-terrain.ts';
import { lagoonSites } from '../terrain/swimming-water.ts';
import { createWorld, projectName, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
export type Destination = Terrain['landscape'] | FjordWorld;
export function releaseDestinations(worlds: readonly FjordWorld[], current: FjordWorld, allowCurrent: boolean) {
    const saved = worlds.filter((slot) => slot.terrain && !slot.game && slot.id !== current.id);
    if (allowCurrent && current.terrain && !current.game) {
        return [current, ...saved];
    }
    return saved;
}

export function hasReleaseSite(world: FjordWorld, item: WorldObject) {
    if (!world.terrain) {
        return false;
    }
    return lagoonSites(world.terrain, swimClearance(item), occupiedSpace(world)).length > 0;
}
function occupiedSpace(world: FjordWorld) {
    return world.objects.map((other) => ({ x: other.x, z: other.z, radius: swimClearance(other).radius }));
}
export function prepareIsland({ studio, item }: { studio: Studio; item: WorldObject; }, destination: Destination) {
    const terrain = typeof destination === 'string'
        ? swimStarter(destination)
        : destination.terrain;
    if (!terrain) {
        return { error: 'Choose a landscape with water.' };
    }
    const occupied = typeof destination === 'string'
        ? []
        : occupiedSpace(destination);
    const sites = lagoonSites(terrain, swimClearance(item), occupied);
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

interface Release {
    readonly destination: Destination;
    readonly world: FjordWorld;
    readonly fish: WorldObject;
    readonly play: boolean;
}
export async function releaseSwimmer(studio: Studio, { destination, world, fish, play }: Release) {
    if (typeof destination === 'string') {
        await studio.files.switchWorld(world);
    }
    else if (destination === studio.snapshot().world) {
        if (!await studio.releaseHere(destination, fish)) {
            return;
        }
    }
    else {
        await studio.files.addCreation(destination, fish);
    }
    if (play && studio.snapshot().world.id === world.id) {
        studio.mode('Play', fish.id);
    }
}
