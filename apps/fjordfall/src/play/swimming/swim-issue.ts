import { hasNonSwimmingMotion } from '../../abilities/ability.ts';
import { swimmingWater } from '../../terrain/swimming-water.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { computeFootprint, overlaps } from '../../world/geometry/footprint.ts';
import { swimClearance } from './swimming-space.ts';

export function swimIssue(item: WorldObject, world: FjordWorld) {
    return swimMotionIssue(item) || swimSiteIssue(item, world);
}

export function swimMotionIssue(item: WorldObject) {
    if (item.swim && hasNonSwimmingMotion(item)) {
        return 'Remove other movement before swimming.';
    }
    if (item.swim?.mode === 'Follow path' && !item.swim.route.length) {
        return 'Add a swim point.';
    }
    return '';
}

export function swimHomeClearance(item: WorldObject) {
    const clearance = swimClearance(item);
    const depth = item.swim?.homeDepth ?? .12;
    return { ...clearance, height: clearance.height + Math.max(0, depth - .32) };
}

export function swimSiteIssue(item: WorldObject, world: FjordWorld, check: 'Home only' | 'Full route' = 'Full route') {
    const settings = item.swim;
    if (!settings) {
        return '';
    }
    if (item.height) {
        return 'Choose water at the surface before swimming.';
    }
    const terrain = world.terrain;
    if (!swimmingWater(terrain, item, swimHomeClearance(item))) {
        return 'Choose deeper open water.';
    }
    if (check === 'Full route' && settings.mode === 'Follow path') {
        const clearance = swimClearance(item);
        const depth = settings.homeDepth ?? .12;
        const solids = world.objects.filter((other) => other.id !== item.id && other.solid).map((other) =>
            computeFootprint(other)
        );
        const footprint = computeFootprint(item);
        const start = { x: item.x, z: item.z, depth };
        let previous = start;
        let heading = footprint.yaw;
        let remaining = 512;
        for (const point of [...settings.route, start]) {
            const dx = point.x - previous.x, dz = point.z - previous.z;
            const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) * 2));
            remaining -= steps;
            if (remaining < 0) {
                return 'Shorten this swim loop.';
            }
            // The swimmer travels along its local X axis. Sweep that rectangle over
            // the full segment so a thin obstacle between samples also counts.
            if (dx || dz) {
                heading = Math.atan2(dz, -dx);
            }
            const swept = {
                ...footprint,
                x: previous.x + dx / 2,
                z: previous.z + dz / 2,
                width: footprint.width + Math.hypot(dx, dz),
                yaw: heading
            };
            if (solids.some((other) => overlaps(swept, other))) {
                return 'Keep the swim path clear of solid creations.';
            }
            const height = clearance.height - .32 + Math.max(previous.depth, point.depth);
            for (let i = 0; i <= steps; i++) {
                const sample = { x: previous.x + dx * i / steps, z: previous.z + dz * i / steps };
                if (!swimmingWater(terrain, sample, { radius: clearance.radius, height })) {
                    return 'Keep the swim path in open water.';
                }
            }
            previous = point;
        }
    }
    return '';
}
