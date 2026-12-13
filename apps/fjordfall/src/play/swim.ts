import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import { swimmingWater } from '../terrain/swimming-water.ts';
import { groundLevel, terrainCell } from '../terrain/voxel-world.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { overlaps } from '../world/footprint.ts';
import type { Participant } from './participant.ts';
import type { PlayObject, PlaySpace } from './play-space.ts';

export const swimModes = ['Free swim', 'Stay nearby', 'Follow path'] as const;
export const personalities = ['Curious', 'Shy', 'Friendly', 'Playful', 'Territorial', 'Social', 'Lazy'] as const;
export interface SwimPoint extends GroundPoint {
    readonly depth: number;
}
export interface Swimming {
    readonly mode: typeof swimModes[number];
    readonly personality: typeof personalities[number];
    readonly radius: number;
    readonly route: readonly SwimPoint[];
}
interface SwimContext {
    readonly space: PlaySpace;
    readonly tick: number;
    readonly step: number;
    readonly players: readonly Participant[];
}
export function swimClearance(item: WorldObject) {
    const size = computeSize(computeVolume(item.sketch));
    return { radius: Math.hypot(size.width, size.depth) / 2, height: size.height + .32 };
}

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

export function swimShore(world: FjordWorld) {
    const fish = world.objects.findLast((item) => item.swim);
    const terrain = world.terrain;
    if (!fish || !terrain) {
        return;
    }
    const x = Math.floor(fish.x);
    for (let d = 1; d <= 14; d++) {
        const z = Math.floor(fish.z) + d;
        if (terrainCell(terrain, { x, z, y: -1 }) !== 'Water') {
            if (d >= 4 && groundLevel(terrain, { x, z }) === 0) {
                return { x: x + .5, z: z + .5 };
            }
            return;
        }
    }
}

function waypoint(body: PlayObject, settings: Swimming, context: SwimContext): SwimPoint {
    if (settings.mode === 'Follow path') {
        return settings.route[body.waypoint] ?? { ...body.item, depth: .12 };
    }
    const time = context.tick * context.step;
    const angle = body.box.yaw + Math.sin(time * .85) * .018;
    const radius = settings.mode === 'Stay nearby' ? settings.radius : Math.min(4 + time, 32);
    const x = body.box.x - Math.cos(angle), z = body.box.z + Math.sin(angle);
    const depth = .16 + .12 * Math.sin(time * 1.7);
    if (Math.hypot(x - body.item.x, z - body.item.z) > radius + .96) {
        return { x: body.item.x, z: body.item.z, depth };
    }
    return { x, z, depth };
}

export function swim(body: PlayObject, context: SwimContext) {
    const { space, step } = context;
    const settings = body.item.swim;
    if (!space.terrain || !settings) {
        return;
    }
    const goal = waypoint(body, settings, context);
    const { x, z, yaw, width, depth } = body.box;
    const dx = goal.x - x, dz = goal.z - z;
    const distance = Math.hypot(dx, dz);
    const speed = body.item.speed * (settings.personality === 'Lazy' ? .45 : 1);
    const stride = Math.min(distance, step * speed);
    const angle = Math.atan2(dz, -dx);
    const delta = Math.atan2(Math.sin(angle - yaw), Math.cos(angle - yaw));
    const rotation = yaw + Math.max(-.06, Math.min(.06, delta));
    const height = body.bounds.height;
    const elevation = body.altitude + Math.max(-step, Math.min(step, -height - goal.depth - body.altitude));
    const candidate = { ...body.box, yaw: rotation };
    if (distance > .001 && Math.abs(delta) < .07) {
        candidate.x += dx * stride / distance;
        candidate.z += dz * stride / distance;
    }
    const clearance = { radius: Math.hypot(width, depth) / 2, height: -elevation };
    const outside = settings.mode === 'Stay nearby' &&
        Math.hypot(candidate.x - body.item.x, candidate.z - body.item.z) > settings.radius;
    const blocked = outside ||
        space.objects.some((other) =>
            other !== body && !other.broken && (other.item.solid || other.item.swim) && overlaps(candidate, other.box)
        );
    if (blocked || !swimmingWater(space.terrain, candidate, clearance)) {
        if (settings.mode !== 'Follow path') {
            body.box = { ...body.box, yaw: yaw + .12 };
        }
        return;
    }
    body.altitude = elevation;
    body.box = candidate;
    if (
        settings.mode === 'Follow path' && distance <= stride && Math.abs(elevation + height + goal.depth) < .001 &&
        (distance < .001 || Math.abs(delta) < .07)
    ) {
        body.waypoint = (body.waypoint + 1) % (settings.route.length + 1);
    }
}
