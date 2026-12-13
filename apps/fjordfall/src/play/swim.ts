import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import { swimmingWater } from '../terrain/swimming-water.ts';
import { groundLevel, terrainCell } from '../terrain/voxel-world.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { overlaps } from '../world/footprint.ts';
import type { Participant } from './participant.ts';
import type { PlayObject, PlaySpace } from './play-space.ts';
import { steerSwimmer, type Steering } from './swimmer-view.ts';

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
    readonly steering?: Steering;
    readonly space: PlaySpace;
    readonly tick: number;
    readonly step: number;
    readonly players: readonly Participant[];
}
export function swimClearance(item: WorldObject) {
    const size = computeSize(computeVolume(item.sketch));
    return { radius: Math.hypot(size.width, size.depth) / 2, height: size.height + .32 };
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

function canSwim(body: PlayObject, space: PlaySpace, { box, altitude }: { box: PlayObject['box']; altitude: number; }) {
    const settings = body.item.swim;
    if (!settings || !space.terrain) {
        return false;
    }
    if (settings.mode === 'Stay nearby' && Math.hypot(box.x - body.item.x, box.z - body.item.z) > settings.radius) {
        return false;
    }
    if (
        space.objects.some((other) =>
            other !== body && !other.broken && (other.item.solid || other.item.swim) && overlaps(box, other.box)
        )
    ) {
        return false;
    }
    return swimmingWater(space.terrain, box, { radius: Math.hypot(box.width, box.depth) / 2, height: -altitude });
}

export function swim(body: PlayObject, context: SwimContext) {
    const { space, step } = context;
    const settings = body.item.swim;
    if (!space.terrain || !settings) {
        return;
    }
    if (context.steering?.id === body.item.id) {
        const next = steerSwimmer(body, context.steering.input, step);
        if (canSwim(body, space, next)) {
            body.box = next.box;
            body.altitude = next.altitude;
        }
        else {
            body.box = { ...body.box, yaw: next.box.yaw };
        }
        return;
    }
    const goal = waypoint(body, settings, context);
    const { x, z, yaw } = body.box;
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
    if (!canSwim(body, space, { box: candidate, altitude: elevation })) {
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
