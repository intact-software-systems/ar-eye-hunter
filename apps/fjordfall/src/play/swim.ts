import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import { shoreFromWater, swimmingWater } from '../terrain/swimming-water.ts';
import { waterCurrent } from '../terrain/water-current.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { overlaps } from '../world/footprint.ts';
import type { Participant } from './participant.ts';
import type { PlayObject, PlaySpace } from './play-space.ts';
import { swimWaypoint } from './swim-waypoint.ts';
import { steerSwimmer, type Steering } from './swimmer-view.ts';

export const swimModes = ['Free swim', 'Stay nearby', 'Follow path'] as const;
export const personalities = ['Curious', 'Shy', 'Friendly', 'Playful', 'Territorial', 'Social', 'Lazy'] as const;
export interface SwimPoint extends GroundPoint {
    readonly depth: number;
}
export interface SwimSchedule {
    readonly activeSeconds: number;
    readonly restSeconds: number;
}
export interface Swimming {
    readonly schedule?: SwimSchedule;
    readonly mode: typeof swimModes[number];
    readonly personality: typeof personalities[number];
    readonly radius: number;
    readonly route: readonly SwimPoint[];
}
export interface SwimContext {
    readonly school?: readonly PlayObject['box'][];
    readonly steering?: Steering;
    readonly feeding?: { readonly id: string; readonly resting: boolean; };
    readonly space: PlaySpace;
    readonly tick: number;
    readonly step: number;
    readonly players: readonly Participant[];
}
export function swimClearance(item: WorldObject) {
    const size = computeSize(computeVolume(item.sketch), item.scale);
    return { radius: Math.hypot(size.width, size.depth) / 2, height: size.height + .32 };
}

export function swimShore(world: FjordWorld) {
    const fish = world.objects.findLast((item) => item.swim);
    const terrain = world.terrain;
    if (!fish || !terrain) {
        return;
    }
    return shoreFromWater(terrain, fish);
}

interface SwimPosition {
    readonly box: PlayObject['box'];
    readonly altitude: number;
}

function turnInPlace(body: PlayObject, space: PlaySpace, yaw: number) {
    const box = { ...body.box, yaw };
    if (canSwim(body, space, { box, altitude: body.altitude })) {
        body.box = box;
        return true;
    }
    return false;
}

function avoidObstacle(body: PlayObject, space: PlaySpace, stride: number) {
    const { x, z, yaw } = body.box;
    if (turnInPlace(body, space, yaw + .12)) {
        return;
    }
    // A long swimmer may need to clear a narrow gap before turning.
    for (const move of [stride, -stride]) {
        const box = { ...body.box, x: x - move * Math.cos(yaw), z: z + move * Math.sin(yaw) };
        if (canSwim(body, space, { box, altitude: body.altitude })) {
            body.box = box;
            break;
        }
    }
}

export function canSwim(
    body: PlayObject,
    space: PlaySpace,
    { box, altitude }: SwimPosition
) {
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

function drift(body: PlayObject, context: SwimContext, { box, altitude }: SwimPosition) {
    const { space, tick, step } = context;
    if (!space.terrain || body.item.swim?.mode === 'Follow path') {
        return box;
    }
    const current = waterCurrent(space.terrain, box, tick * step);
    if (!current) {
        return box;
    }
    const offset = { ...box, x: box.x + current.x * step, z: box.z + current.z * step };
    return canSwim(body, space, { box: offset, altitude }) ? offset : box;
}

function breach(body: PlayObject, context: SwimContext, settings: Swimming) {
    const { tick, step, space } = context;
    if (!body.breach) {
        if (
            settings.personality !== 'Playful' || settings.mode === 'Follow path' || tick % 600 !== 180 ||
            context.steering?.id === body.item.id || context.feeding?.id === body.item.id ||
            body.altitude < -body.bounds.height - .32 || !canSwim(body, space, body)
        ) {
            return false;
        }
        body.breach = { start: tick, altitude: body.altitude, pitch: 0 };
    }
    const { start, altitude } = body.breach;
    const time = (tick - start + 1) * step;
    const rise = 6.6 * time - 4.905 * time * time;
    const { x, z, yaw } = body.box;
    const stride = body.item.speed * step;
    const box = { ...body.box, x: x - stride * Math.cos(yaw), z: z + stride * Math.sin(yaw) };
    // Reserve a submerged landing at every step, including when the fish clears the surface.
    if (canSwim(body, space, { box, altitude })) {
        body.box = box;
    }
    const velocity = 6.6 - 9.81 * time;
    body.breach.pitch = -.42 * Math.atan2(velocity, body.item.speed) * Math.min(1, Math.max(0, rise));
    body.altitude = altitude + Math.max(0, rise);
    if (rise <= 0) {
        body.breach = undefined;
    }
    return true;
}

export function swim(body: PlayObject, context: SwimContext) {
    const { space, step } = context;
    const settings = body.item.swim;
    if (!space.terrain || !settings) {
        return;
    }
    const { schedule } = settings;
    if (schedule && !body.breach && context.steering?.id !== body.item.id && context.feeding?.id !== body.item.id) {
        const active = Math.round(schedule.activeSeconds / step);
        const rest = Math.round(schedule.restSeconds / step);
        if ((context.tick - 1) % (active + rest) >= active) {
            return;
        }
    }
    if (breach(body, context, settings)) {
        body.swimTicks++;
        return;
    }
    if (context.steering?.id === body.item.id) {
        const { input } = context.steering;
        if (input.move || input.strafe || input.lift) {
            body.swimTicks++;
        }
        const next = steerSwimmer(body, input, step);
        if (canSwim(body, space, next)) {
            body.box = drift(body, context, next);
            body.altitude = next.altitude;
        }
        else {
            turnInPlace(body, space, next.box.yaw);
        }
        return;
    }
    const feeding = context.feeding?.id === body.item.id;
    const resting = !schedule && settings.mode !== 'Follow path' && settings.personality === 'Lazy' &&
        context.tick % 600 >= 360 &&
        context.tick % 600 < 480;
    if (feeding || resting) {
        if (feeding && !context.feeding?.resting) {
            body.swimTicks++;
        }
        const depth = feeding ? .035 : .16 + .04 * Math.sin(context.tick * step * 2);
        const altitude = body.altitude + Math.max(-step, Math.min(step, -body.bounds.height - depth - body.altitude));
        if (canSwim(body, space, { box: body.box, altitude })) {
            body.altitude = altitude;
        }
        return;
    }
    body.swimTicks++;
    followWaypoint(body, settings, context);
}

function followWaypoint(body: PlayObject, settings: Swimming, context: SwimContext) {
    const { space, step } = context;
    const goal = swimWaypoint(body, settings, context);
    const { x, z, yaw } = body.box;
    const dx = goal.x - x, dz = goal.z - z;
    const distance = Math.hypot(dx, dz);
    const speed = body.item.speed * (settings.personality === 'Lazy' ? .45 : 1);
    const stride = Math.min(distance, step * speed);
    const angle = distance < .001 ? yaw : Math.atan2(dz, -dx);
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
            avoidObstacle(body, space, stride);
        }
        return;
    }
    body.altitude = elevation;
    body.box = drift(body, context, { box: candidate, altitude: elevation });
    if (
        settings.mode === 'Follow path' && distance <= stride && Math.abs(elevation + height + goal.depth) < .001 &&
        (distance < .001 || Math.abs(delta) < .07)
    ) {
        body.waypoint = (body.waypoint + 1) % (settings.route.length + 1);
    }
}
