import type { Footprint } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import {
    intersects,
    overlapsHeight,
    overlapsWalker,
    radius
} from './collision.ts';
import { fallenBranch } from './fallen-branch.ts';
import type { PlaySpace } from './play-space.ts';

export interface ObstructedInput {
    readonly body: Footprint;
    readonly space: PlaySpace;
    readonly feet: number;
    readonly height: number;
    readonly driving: boolean;
    readonly platform?: PlayObject;
}
export function resolveObstacle({ body, space, feet, height, driving, platform }: ObstructedInput) {
    if (space.branch && space.branch.lift < 1 && feet < .85 && intersects(body, fallenBranch, !driving)) {
        return 'a fallen branch';
    }
    function meetsPlayer(point: Footprint, elevation: number) {
        return overlapsWalker({ elevation }, feet, height) &&
            (driving ? intersects(point, body, true) : Math.hypot(body.x - point.x, body.z - point.z) < 2 * radius);
    }
    for (const walker of space.walkers) {
        if (meetsPlayer(walker, walker.elevation)) {
            return 'a player';
        }
    }
    for (const object of space.objects) {
        if (
            object === platform || object.open || object.broken || object.heldBy ||
            (object.carrier && !object.grip && object.carrier.load !== object)
        ) {
            continue;
        }
        const occupied = space.occupied.has(object);
        if (occupied && object.item.abilities?.rideable && meetsPlayer(object.box, object.deck)) {
            return 'a rider';
        }
        if (
            (object.item.solid || occupied) && overlapsHeight(object, feet, height) &&
            intersects(body, object.box, !driving)
        ) {
            return object.item.name;
        }
    }
    return undefined;
}
