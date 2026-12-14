import { groundLevel } from '../terrain/voxel-world.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import { PlayObject } from './play-space.ts';

// Initialize physical bodies in stable ID order, independently of draw order.
export function createPlayObjects(world: FjordWorld) {
    const bodies = world.objects.map((item) => {
        const body = new PlayObject(item);
        if (item.abilities?.enabled.includes('Fly')) {
            body.altitude = body.placementHeight;
            body.placementHeight = 0;
        }
        if (world.terrain) {
            const submerged = world.game?.diving && !item.swim &&
                world.game.objectives.some((objective) => objective.object === item.id);
            body.floor = groundLevel(world.terrain, body.box, submerged);
            if (item.swim) {
                body.altitude = -body.bounds.height - .12;
            }
        }
        return body;
    });
    return bodies.sort((a, b) => a.item.id < b.item.id ? -1 : 1);
}
