import { copyWorld } from '../library/copy-world.ts';
import { swimClearance } from '../play/swim.ts';
import { starterTerrain } from '../terrain/landscapes.ts';
import { lagoonSites } from '../terrain/swimming-water.ts';
import { createWorld, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import { projectName } from '../world/project-name.ts';
import type { Studio } from '../world/studio.ts';
export type Destination = 'Archipelago' | 'Fjordfall' | FjordWorld;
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
        ? starterTerrain(destination)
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
