import { swimmingWater } from '../terrain/swimming-water.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { swimClearance } from './swim.ts';

export function swimIssue(item: WorldObject, world: FjordWorld) {
    const settings = item.swim;
    if (!settings) {
        return '';
    }
    if (
        item.behavior || item.height ||
        item.abilities?.enabled.some((name) => !['Light up', 'Play sound', 'Bounce', 'Teleport'].includes(name))
    ) {
        return 'Remove other movement before swimming.';
    }
    const terrain = world.terrain;
    const clearance = swimClearance(item);
    if (!terrain || !swimmingWater(terrain, item, clearance)) {
        return 'Choose deeper open water.';
    }
    if (settings.mode === 'Follow path') {
        if (!settings.route.length) {
            return 'Add a swim point.';
        }
        const start = { x: item.x, z: item.z, depth: .12 };
        let previous = start;
        let remaining = 512;
        for (const point of [...settings.route, start]) {
            const dx = point.x - previous.x, dz = point.z - previous.z;
            const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) * 2));
            remaining -= steps;
            if (remaining < 0) {
                return 'Shorten this swim loop.';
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
