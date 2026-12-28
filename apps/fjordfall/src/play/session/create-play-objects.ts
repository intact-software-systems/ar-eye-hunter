import { hasNonSwimmingMotion } from '../../abilities/ability.ts';
import { isDeepBlue } from '../../games/fantasy/destination.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import { coveFloor } from '../../world/geometry/placement-bounds.ts';
import { PlayObject } from '../play-object.ts';

// Initialize physical bodies in stable ID order, independently of draw order.
export function createPlayObjects(world: FjordWorld) {
    const deepBlue = isDeepBlue(world.game);
    const bodies: PlayObject[] = [];
    for (const item of world.objects) {
        const enabled = item.abilities?.enabled;
        const submarine = deepBlue && item.id === 'ride' && !!enabled?.includes('Drive') &&
            !enabled.includes('Fly') && !enabled.includes('Float') && !item.swim;
        const body = new PlayObject(item, submarine);
        if (enabled?.includes('Fly')) {
            body.altitude = body.placementHeight;
            body.placementHeight = 0;
        }
        if (world.terrain) {
            const scenery = deepBlue && !hasNonSwimmingMotion(item);
            const objective = world.game?.diving && world.game.objectives.some((goal) => goal.object === item.id);
            const submerged = !item.swim && (submarine || scenery || objective);
            body.floor = groundLevel(world.terrain, body.box, submerged);
        }
        else {
            body.floor = coveFloor(item, body.box);
        }
        if (item.swim) {
            body.altitude = -body.bounds.height - (item.swim.homeDepth ?? .12);
        }
        if (world.game?.objectives.some((goal) => goal.kind === 'Build' && goal.object === item.id)) {
            body.altitude = Math.min(0, .2 - body.bounds.height);
        }
        bodies.push(body);
    }
    return bodies.sort((a, b) => a.item.id < b.item.id ? -1 : 1);
}
