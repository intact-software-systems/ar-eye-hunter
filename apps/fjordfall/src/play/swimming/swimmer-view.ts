import { cameraDepth } from '../../terrain/swimming-water.ts';
import { coveWaterDepth, coveWaterLevel } from '../../world/cove.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { projectedRadius } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import type { PlayFrame, PlayInput } from '../solo-play.ts';
import { covePitch, coveYaw } from '../travel/compute-chase-offset.ts';
import { verticalFovDegrees } from '../visibility.ts';

export interface SwimmerView {
    readonly id: string;
    readonly mode: 'Follow' | 'Become';
    readonly ashore?: boolean;
    readonly landmark?: GroundPoint;
}

export interface Steering {
    readonly id: string;
    readonly input: PlayInput;
    readonly ashore?: boolean;
}

export interface ShoreView {
    readonly mode: 'Shore';
    readonly body: PlayObject;
    readonly yaw: number;
    readonly landmark?: never;
}

const coveShorePitch = -1.03;

export function swimmerControls(
    view: SwimmerView | undefined,
    bodies: ReadonlyMap<string, PlayObject>,
    input: PlayInput
) {
    if (!view) {
        return;
    }
    const body = bodies.get(view.id);
    if (!body?.item.swim || body.broken) {
        return;
    }
    return {
        ...view,
        body,
        steering: view.mode === 'Become' ? { id: view.id, input, ashore: view.ashore } : undefined
    };
}

export function computeFinLength({ width, height, depth }: Pick<PlayObject['bounds'], 'width' | 'height' | 'depth'>) {
    return Math.max(width, height, depth) * .24;
}

// Choose once at arrival so passing swimmers cannot flip the camera during a visit.
export function createShoreView(body: PlayObject, objects: readonly PlayObject[]): ShoreView {
    if (body.floor !== coveWaterLevel) {
        return { mode: 'Shore', body, yaw: 0 };
    }
    const { x, z } = body.box;
    const yaw = coveYaw(z);
    const side = Math.cos(yaw);
    const opposite = { x, z: z - side * body.bounds.height };
    if (!coveWaterDepth(opposite, .1, .1)) {
        return { mode: 'Shore', body, yaw };
    }
    let blocked = false;
    for (const other of objects) {
        if (
            other === body || !other.item.swim || other.broken ||
            Math.abs(other.box.x - x) > projectedRadius(other.box, 0)
        ) {
            continue;
        }
        const offset = (other.box.z - z) * side;
        const gap = Math.abs(offset) - projectedRadius(other.box, Math.PI / 2);
        const sightLine = body.elevation + body.bounds.y - gap * Math.tan(coveShorePitch);
        if (other.deck < sightLine) {
            continue;
        }
        if (offset < 0) {
            return { mode: 'Shore', body, yaw };
        }
        blocked = true;
    }
    return { mode: 'Shore', body, yaw: blocked ? Math.PI - yaw : yaw };
}

export function swimmerFrame(
    frame: PlayFrame,
    view: ReturnType<typeof swimmerControls> | ShoreView,
    aspect: number
): PlayFrame {
    if (!view) {
        return frame;
    }
    const { bounds, item } = view.body;
    const fish = frame.poses.find((pose) => pose.id === item.id);
    if (!fish) {
        return frame;
    }
    const heading = view.mode === 'Become' ? fish.yaw + Math.PI / 2 : undefined;
    let yaw = view.mode === 'Shore' ? view.yaw : heading ?? 0;
    // Free steering needs both the painted side and the water ahead. Guided routes frame their own target.
    if (view.mode === 'Become' && !view.landmark) {
        yaw -= Math.PI / 5;
    }
    if (view.landmark) {
        // Ease back to the swimmer's heading as the landmark passes behind it.
        const dx = view.landmark.x - fish.x;
        const dz = view.landmark.z - fish.z;
        const lateral = dx * Math.cos(yaw) - dz * Math.sin(yaw);
        const forward = -dx * Math.sin(yaw) - dz * Math.cos(yaw);
        yaw -= Math.atan2(lateral, Math.abs(forward)) * .82;
    }

    const halfAngle = Math.atan(Math.tan(verticalFovDegrees * Math.PI / 360) * Math.min(1, Math.max(.1, aspect)) * .84);
    const tail = item.swimDesign?.fin ? computeFinLength(bounds) : 0;
    const radius = Math.hypot(bounds.width, bounds.height, bounds.depth) / 2 + tail;
    const shore = view.mode === 'Shore';
    const cove = view.body.floor === coveWaterLevel;
    const drift = shore ? Math.min(cove ? radius * .15 : radius, item.speed * 1.5) : 0;
    const distance = Math.max(view.landmark ? 13 : 3, (radius + drift) / Math.sin(halfAngle));
    // Keep the shore shot still while the swimmer is near home. Follow centres every movement.
    const displacement = Math.hypot(fish.x - item.x, fish.z - item.z);
    const fraction = drift ? Math.min(1, drift / displacement) : 0;
    const x = fish.x + (item.x - fish.x) * fraction;
    const z = fish.z + (item.z - fish.z) * fraction;
    const desired = shore ? (cove ? coveShorePitch : -.82) : -.48;
    const pitch = cove ? covePitch({ x, z, yaw, distance, desired }) : desired;
    const reach = distance * Math.cos(pitch);
    const camera = {
        x: x + reach * Math.sin(yaw),
        z: z + reach * Math.cos(yaw),
        y: fish.y + bounds.y - distance * Math.sin(pitch),
        ...(heading !== undefined ? { heading } : {}),
        yaw,
        // Leave room below the swimmer for the touch actions.
        pitch: cove ? pitch : view.landmark ? -.39 : shore && aspect < .8 ? pitch - .14 : pitch
    };
    return { ...frame, camera, prompt: '', ...(cove ? { depth: cameraDepth(undefined, camera) } : {}) };
}

export function steerSwimmer(body: PlayObject, input: PlayInput, step: number) {
    const yaw = body.box.yaw - input.strafe * step * 2;
    const distance = body.item.speed * step * input.move;
    const box = {
        ...body.box,
        yaw,
        x: body.box.x - distance * Math.cos(yaw),
        z: body.box.z + distance * Math.sin(yaw)
    };
    // A flying fish can always dive back into the water directly beneath it.
    if (body.item.travelDesign?.wings && (input.lift || body.altitude > -body.bounds.height)) {
        const lift = (input.lift ?? 0) * step * 3;
        return { box, altitude: Math.min(4, body.altitude + lift) };
    }
    // A diver returns gradually to neutral depth after the player lets go.
    const depth = Math.max(.05, Math.min(.3, .12 * body.physics.weight));
    const restore = (-body.bounds.height - depth - body.altitude) * (1 - Math.exp(-step * 2));
    const rise = input.lift ? input.lift * step : Math.max(-step, Math.min(step, restore));
    const altitude = Math.min(-body.bounds.height - .04, body.altitude + rise);
    return { box, altitude };
}
