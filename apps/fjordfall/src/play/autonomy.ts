import { nearbyRadius } from '../abilities/ability.ts';
import { effectRadius } from '../abilities/world-effect.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { inspectStep } from './companions/inspection.ts';
import type { Participant } from './participant.ts';
import { touchesSolid } from './physics/collision.ts';
import type { PlaySpace } from './physics/play-space.ts';
import { unloadCargo } from './physics/unload-cargo.ts';
import type { PlayObject } from './play-object.ts';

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
    readonly call?: PlayObject;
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
        cargo.placementHeight = 0;
    }
    if (!touchesSolid(body.box, dock.box, true)) {
        return dock.box;
    }
    unloadCargo(cargo, dock, space);
}

function abilityDestination(options: WorldObject['abilities']) {
    if (options?.enabled.includes('Follow')) {
        return 'Follow';
    }
    if (options?.enabled.includes('Move')) {
        return 'Patrol';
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
    const kind = settings?.kind ?? abilityDestination(options);
    if (body.inspection) {
        if (!context.call) {
            return inspectStep(body, context.space, context.tick);
        }
        body.inspection = undefined;
    }
    if (kind === 'Patrol') {
        if (!settings && options?.moveNearby && (!nearest || distance(nearest) > nearbyRadius)) {
            return;
        }
        const route = settings?.route ?? options!.route;
        const point = route[body.waypoint] ?? body.item;
        if (distance(point) < 0.05) {
            body.waypoint = (body.waypoint + 1) % (route.length + 1);
        }
        return point;
    }
    if (kind === 'Follow') {
        const call = context.call;
        if (call && call !== body && !call.broken && distance(call.box) <= effectRadius) {
            return distance(call.box) > 1 ? call.box : undefined;
        }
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
        case 'React':
            reactToPlayer(body, context.space, !!nearest && distance(nearest) <= settings.range);
            return;
    }
}

function reactToPlayer(body: PlayObject, space: PlaySpace, active: boolean) {
    if (body.item.behavior?.effect === 'Light up') {
        body.lit = active;
    }
    else if (
        active || !space.walkers.some((point) =>
            Math.hypot(point.x - body.box.x, point.z - body.box.z) <
                Math.hypot(body.box.width, body.box.depth) / 2 + .32
        )
    ) {
        body.open = active;
    }
}
