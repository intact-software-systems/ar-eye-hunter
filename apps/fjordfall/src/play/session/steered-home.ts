import { groundLevel } from '../../terrain/voxel-world.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { coveFloor } from '../../world/geometry/placement-bounds.ts';
import type { SwimmerView } from '../swimming/swimmer-view.ts';
import type { SimulationState } from './simulation-state.ts';

export function steeredHome(
    session: SimulationState,
    item: WorldObject,
    view: SwimmerView | undefined
): WorldObject | string {
    const body = session.byId.get(item.id);
    if (
        !body || body.broken || !session.world.objects.includes(item) || session.access || session.game ||
        session.previewId
    ) {
        return 'Return to the drawing and try again.';
    }
    const steering = item.swim
        ? view?.mode === 'Become' && view.id === item.id
        : session.players.get('solo')?.driver === body;
    if (!steering) {
        return 'Take control first.';
    }
    if (body.load || body.carrier || body.heldBy) {
        return 'Set the load down first.';
    }

    const { x, z, yaw } = body.box;
    const angle = body.modelYaw(yaw);
    const quarter = Math.round(angle / (Math.PI / 2));
    const turns = ((quarter % 4) + 4) % 4;
    const headingOffset = angle - quarter * Math.PI / 2;
    const pose = { x, z, turns, headingOffset };
    if (item.swim) {
        const homeDepth = body.floor - body.elevation - body.bounds.height;
        if (view?.ashore || body.breach || homeDepth < 0) {
            return 'Swim back under water first.';
        }
        return { ...item, ...pose, swim: { ...item.swim, homeDepth } };
    }
    const terrain = session.world.terrain;
    const height = body.elevation - (terrain ? groundLevel(terrain, body.box) : coveFloor(item, body.box));
    if (height < 0 || height > 64) {
        return 'Choose a lower, clear spot.';
    }
    return { ...item, ...pose, height };
}
