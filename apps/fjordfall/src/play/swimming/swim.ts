import type { GroundPoint } from '../../world/fjord-world.ts';
import type { Participant } from '../participant.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import type { PlayObject } from '../play-object.ts';
import { bellPulse } from './bell-pulse.ts';
import { swimWaypoint } from './swim-waypoint.ts';
import { steerSwimmer, type Steering } from './swimmer-view.ts';
import { avoidObstacle, canSwim, drift, turnInPlace } from './swimming-space.ts';
import { travelAshore } from './travel-ashore.ts';

export const swimModes = ['Free swim', 'Stay nearby', 'Follow path'] as const;
export const personalities = [
    'Curious',
    'Shy',
    'Friendly',
    'Playful',
    'Territorial',
    'Social',
    'Lazy',
    'Pulsing',
    'Rippling'
] as const;
export interface SwimPoint extends GroundPoint {
    readonly depth: number;
}
export interface SwimSchedule {
    readonly activeSeconds: number;
    readonly restSeconds: number;
}
export interface Swimming {
    readonly homeDepth?: number;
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
    if (travelAshore(body, context)) {
        return;
    }
    const landing = -body.bounds.height - .12;
    if (
        body.item.travelDesign?.wings && !body.breach && context.steering?.id !== body.item.id &&
        body.altitude > landing
    ) {
        body.altitude = Math.max(landing, body.altitude - 3 * step);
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
        steerInWater(body, context, context.steering);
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
    const pace = settings.personality === 'Pulsing'
        ? .35 + .65 * bellPulse(body.swimTicks)
        : settings.personality === 'Lazy'
        ? .45
        : 1;
    const speed = body.item.speed * pace;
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

function steerInWater(body: PlayObject, context: SwimContext, steering: Steering) {
    const { space, step } = context;
    const landing = -body.bounds.height - .12;
    const { input } = steering;
    if (input.move || input.strafe || input.lift) {
        body.swimTicks++;
    }
    const next = steerSwimmer(body, input, step);
    const flying = !!body.item.travelDesign?.wings && next.altitude > landing;
    if (canSwim(body, space, flying ? { box: next.box, altitude: landing } : next)) {
        body.box = flying ? next.box : drift(body, context, next);
        body.altitude = next.altitude;
    }
    else {
        if (
            body.item.travelDesign?.wings && next.altitude < body.altitude &&
            canSwim(body, space, { box: body.box, altitude: Math.min(next.altitude, landing) })
        ) {
            body.altitude = next.altitude;
        }
        turnInPlace(body, space, next.box.yaw);
    }
}
