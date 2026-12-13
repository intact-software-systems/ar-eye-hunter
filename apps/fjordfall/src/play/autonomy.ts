import { supportAt } from '../terrain/voxel-world.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { overlaps, projectedRadius } from '../world/footprint.ts';
import type { Participant } from './participant.ts';
import {
    blocked,
    touchesSolid,
    type PlayObject,
    type PlaySpace
} from './play-space.ts';

export const behaviors = ['Follow', 'Wander', 'Patrol', 'Flee', 'Return home', 'Seek', 'Carry', 'React'] as const;
export interface Behavior {
    readonly kind: typeof behaviors[number];
    readonly target: string;
    readonly destination: string;
    readonly range: number;
    readonly spacing: number;
    readonly home: GroundPoint;
    readonly route: readonly GroundPoint[];
    readonly effect: 'Light up' | 'Open';
}
export function defaultBehavior(item: WorldObject): Behavior {
    return {
        kind: 'Follow',
        target: '',
        destination: '',
        range: 6,
        spacing: 1,
        home: { x: item.x, z: item.z },
        route: [],
        effect: 'Light up'
    };
}
interface Context {
    readonly players: readonly Participant[];
    readonly space: PlaySpace;
    readonly tick: number;
}
function wander(body: PlayObject, settings: Behavior, tick: number) {
    let seed = Math.floor(tick / 180) + 1;
    for (const c of body.item.id) {
        seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
    }
    const angle = seed * 0.00001;
    return {
        x: settings.home.x + settings.range * Math.cos(angle),
        z: settings.home.z + settings.range * Math.sin(angle)
    };
}
function cargoGoal(body: PlayObject, settings: Behavior, space: PlaySpace) {
    const cargo = space.objects.find((other) => other.item.id === settings.target);
    const dock = space.objects.find((other) => other.item.id === settings.destination);
    if (!cargo || !dock || cargo.broken || space.occupied.has(cargo) || cargo.heldBy) {
        return;
    }
    if (cargo.carrier && cargo.carrier !== body) {
        return;
    }
    if (!cargo.carrier) {
        if (touchesSolid(cargo.box, dock.box, true)) {
            return;
        }
        if (!touchesSolid(body.box, cargo.box, true)) {
            return cargo.box;
        }
        cargo.carrier = body;
    }
    if (!touchesSolid(body.box, dock.box, true)) {
        return dock.box;
    }
    unloadCargo({ cargo, carrier: body, dock, space });
}

interface Delivery {
    readonly cargo: PlayObject;
    readonly carrier: PlayObject;
    readonly dock: PlayObject;
    readonly space: PlaySpace;
}

function unloadCargo({ cargo, carrier, dock, space }: Delivery) {
    // Try each dock face. The cargo can have a different orientation and size.
    for (let side = 0; side < 4; side++) {
        const axis = dock.box.yaw + side * Math.PI / 2;
        const offset = projectedRadius(dock.box, axis) + projectedRadius(cargo.box, axis) + 0.01;
        const box = {
            ...cargo.box,
            x: dock.box.x + offset * Math.cos(axis),
            z: dock.box.z - offset * Math.sin(axis)
        };
        const floor = space.terrain ? supportAt(space.terrain, box, dock.floor) : 0;
        if (floor === undefined || overlaps(box, carrier.box)) {
            continue;
        }
        if (blocked(box, { ...space, floor }, { altitude: 0, height: cargo.bounds.height })) {
            continue;
        }
        cargo.box = box;
        cargo.floor = floor;
        cargo.altitude = 0;
        cargo.carrier = undefined;
        return;
    }
}
export function destinationFor(body: PlayObject, context: Context): GroundPoint | undefined {
    const settings = body.item.behavior;
    const options = body.item.abilities;
    const { x, z } = body.box;
    const distance = (point: GroundPoint) => Math.hypot(point.x - x, point.z - z);
    const nearest =
        context.players.map((player) => player.driver?.box ?? player.pedestrian).sort((a, b) =>
            distance(a) - distance(b)
        )[0];
    const kind = settings?.kind ??
        (options?.enabled.includes('Follow') ? 'Follow' : options?.enabled.includes('Move') ? 'Patrol' : undefined);
    if (!kind) {
        return;
    }
    if (kind === 'Patrol') {
        const route = settings?.route ?? options!.route;
        const point = route[body.waypoint] ?? body.item;
        if (distance(point) < 0.05) {
            body.waypoint = (body.waypoint + 1) % (route.length + 1);
        }
        return point;
    }
    if (kind === 'Follow') {
        return nearest && distance(nearest) > (settings?.spacing ?? 2) ? nearest : undefined;
    }
    if (!settings) {
        return;
    }
    switch (kind) {
        case 'Flee':
            return nearest && distance(nearest) < settings.range
                ? { x: x * 2 - nearest.x, z: z * 2 - nearest.z }
                : settings.home;
        case 'Return home':
            return settings.home;
        case 'Wander':
            return wander(body, settings, context.tick);
        case 'Seek':
            return context.space.objects.find((other) => other.item.id === settings.target && !other.broken)?.box ??
                settings.home;
        case 'Carry':
            return cargoGoal(body, settings, context.space);
        case 'React': {
            const active = !!nearest && distance(nearest) <= settings.range;
            if (settings.effect === 'Light up') {
                body.lit = active;
            }
            else if (
                active ||
                !context.space.walkers.some((point) =>
                    distance(point) < Math.hypot(body.box.width, body.box.depth) / 2 + 0.32
                )
            ) {
                body.open = active;
            }
            return;
        }
    }
}
