import { groundLevel } from '../../terrain/voxel-world.ts';
import type { Placement } from '../collection.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { projectedRadius } from '../geometry/footprint.ts';
import { placementBounds } from '../geometry/placement-bounds.ts';

export const snapFaces = ['Top', 'Bottom', 'Left', 'Right', 'Front', 'Back'] as const;
export interface Snap {
    readonly target: WorldObject;
    readonly face: typeof snapFaces[number];
    readonly across: number;
    readonly along: number;
}

export function snapPlacement(
    world: FjordWorld,
    { pending, companions }: Placement,
    { target, face, across, along }: Snap
) {
    if (!snapFaces.includes(face) || ![-1, 0, 1].includes(across) || ![-1, 0, 1].includes(along)) {
        return 'Choose a snap point on the target face.';
    }
    if (!world.objects.includes(target)) {
        return 'The target changed. Choose it again.';
    }
    if (
        target.id === pending.id || companions?.some((o) => o.id === target.id) ||
        pending.group && pending.group === target.group
    ) {
        return 'Choose another creation outside this group.';
    }
    const fixed = placementBounds(target, world.terrain);
    const moving = placementBounds(pending, world.terrain);
    const fx = projectedRadius(fixed, 0), fz = projectedRadius(fixed, Math.PI / 2);
    const mx = projectedRadius(moving, 0), mz = projectedRadius(moving, Math.PI / 2);
    const height = moving.top - moving.bottom;
    // Match corresponding points on the two facing rectangles in world axes.
    const side = face === 'Right' || face === 'Left';
    const end = face === 'Front' || face === 'Back';
    const x = fixed.x + (side ? (face === 'Right' ? 1 : -1) * (fx + mx) : across * (fx - mx));
    const z = fixed.z + (end ? (face === 'Front' ? 1 : -1) * (fz + mz) : (side ? across : along) * (fz - mz));
    const bottom = face === 'Top' ? fixed.top : face === 'Bottom'
        ? fixed.bottom - height
        : fixed.bottom + (fixed.top - fixed.bottom - height) * (along + 1) / 2;
    const lift = bottom - (world.terrain ? groundLevel(world.terrain, { x, z }) : 0);
    if (lift < -1e-8) {
        return 'This snap would go below ground. Try the top or another edge.';
    }
    const change = lift - (pending.height ?? 0);
    if (
        lift > 64 || companions?.some((o) => {
            const y = (o.height ?? 0) + change;
            return y < 0 || y > 64;
        })
    ) {
        return 'The group would exceed the height limits. Choose another face.';
    }
    return { ...pending, x, z, height: Math.max(0, lift) };
}

export function attachCreations(world: FjordWorld, pending: WorldObject, target: WorldObject): FjordWorld {
    const group = target.group ?? target.id;
    const objects = world.objects.map((item) => {
        if (item.group === group) {
            return item;
        }
        if (item.id === target.id || item.id === pending.id || pending.group && item.group === pending.group) {
            return { ...item, group };
        }
        return item;
    });
    return { ...world, objects };
}
