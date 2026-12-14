import type { Terrain } from '../terrain/landscapes.ts';
import type { FjordWorld, WorldObject } from './fjord-world.ts';
import type { Studio } from './studio.ts';
export type Destination = Terrain['landscape'] | FjordWorld;
interface Release {
    readonly destination: Destination;
    readonly world: FjordWorld;
    readonly item: WorldObject;
    readonly play: boolean;
}
export async function releaseCreation(studio: Studio, { destination, world, item, play }: Release) {
    if (typeof destination === 'string') {
        await studio.files.switchWorld(world);
    }
    else if (destination === studio.snapshot().world) {
        if (!await studio.releaseHere(destination, item)) {
            return;
        }
    }
    else {
        await studio.files.addCreation(destination, item);
    }
    if (play && studio.snapshot().world.id === world.id) {
        studio.mode('Play', item.id);
    }
}
