import { copyWorld } from '../library/copy-world.ts';
import { swimClearance } from '../play/swim.ts';
import { createTerrain } from '../terrain/landscapes.ts';
import { lagoonSites } from '../terrain/swimming-water.ts';
import { createWorld, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
export type Destination = 'Archipelago' | 'Fjordfall' | FjordWorld;
export function prepareIsland({ studio, item }: { studio: Studio; item: WorldObject; }, destination: Destination) {
    const terrain = typeof destination === 'string'
        ? createTerrain(destination, 256, destination === 'Archipelago' ? 715 : 7)
        : destination.terrain;
    if (!terrain) {
        return { error: 'Choose a landscape with water.' };
    }
    const occupied = typeof destination === 'string'
        ? []
        : destination.objects.map((other) => ({ x: other.x, z: other.z, radius: swimClearance(other).radius }));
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
            ? { ...copy.right, terrain, name: destination, objects: [] }
            : destination,
        fish
    };
}
