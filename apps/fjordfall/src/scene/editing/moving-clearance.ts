import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { overlaps } from '../../world/geometry/footprint.ts';
import { placementBounds } from '../../world/geometry/placement-bounds.ts';
import { computePreviewBounds } from '../camera/camera-fit.ts';

// Include clips that are waiting for a switch. They can swing through a
// neighbour even when their first and last poses match.
export function movingSpace(item: WorldObject) {
    if (item.parts?.some((part) => !part.hidden && part.clip)) {
        return computePreviewBounds(item, 'all');
    }
}

function motionBounds(item: WorldObject, terrain: FjordWorld['terrain'], space = movingSpace(item)) {
    const box = placementBounds(item, terrain);
    if (!space) {
        return box;
    }
    const bottom = box.bottom + space.bottom;
    return { x: item.x, z: item.z, width: space.width, depth: space.depth, yaw: 0, bottom, top: bottom + space.height };
}

interface MovingClearance extends ReturnType<typeof computePreviewBounds> {
    readonly obstacle: string | undefined;
}

interface MovingClearanceCheck {
    (item: WorldObject, neighbours: readonly WorldObject[]): MovingClearance | undefined;
}

// During a drag the scenery is unchanged. Cache its swept bounds only for
// this terrain and let old object revisions disappear as they are replaced.
export function createMovingClearanceCheck(terrain: FjordWorld['terrain']): MovingClearanceCheck {
    const bounds = new WeakMap<WorldObject, ReturnType<typeof motionBounds>>();
    return function movingClearance (item, neighbours) {
        const space = movingSpace(item);
        if (!space) {
            return;
        }
        const sweep = motionBounds(item, terrain, space);
        const obstacle = neighbours.find((other) => {
            if (other.id === item.id) {
                return false;
            }
            let box = bounds.get(other);
            if (!box) {
                box = motionBounds(other, terrain);
                bounds.set(other, box);
            }
            return sweep.bottom < box.top && sweep.top > box.bottom && overlaps(sweep, box);
        });
        return { ...space, obstacle: obstacle?.name };
    };
}
