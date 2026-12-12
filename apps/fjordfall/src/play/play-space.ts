import {
    BLOCK_SIZE,
    computeSize,
    computeVolume,
    GRID_SIZE
} from '../drawing/extrusion.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import {
    computeFootprint,
    onGround,
    overlaps,
    type Footprint
} from '../world/footprint.ts';

export class PlayObject {
    readonly item: Pick<WorldObject, 'id' | 'name' | 'rules' | 'solid' | 'forward' | 'speed'>;
    readonly height: number;
    box: Footprint;
    open = false;
    flashTick = -Infinity;
    get elevation() {
        return this.open ? GRID_SIZE * BLOCK_SIZE + 1 : 0;
    }

    constructor(item: WorldObject) {
        const { id, name, rules, solid, forward, speed } = item;
        this.item = { id, name, rules: structuredClone(rules), solid, forward, speed };
        const volume = computeVolume(item.sketch);
        this.height = computeSize(volume).height;
        this.box = computeFootprint(item, volume);
    }
}

export interface Travel {
    readonly from: Footprint;
    readonly to: Footprint;
    readonly driver: PlayObject | undefined;
    readonly objects: readonly PlayObject[];
}
export interface TravelResult {
    readonly box: Footprint;
    readonly contacts: Set<PlayObject>;
    readonly stopped: boolean;
}

const radius = 0.32;
const stride = BLOCK_SIZE / 3;

export function walkingFootprint(point: GroundPoint): Footprint {
    return { x: point.x, z: point.z, yaw: 0, width: 2 * radius, depth: 2 * radius };
}

function intersects(body: Footprint, box: Footprint, walking: boolean) {
    return walking ? computeDistance(body, box) < radius : overlaps(body, box);
}

export function blocksClosing(target: PlayObject, objects: readonly PlayObject[], pedestrian: Footprint | undefined) {
    if (pedestrian && intersects(pedestrian, target.box, true)) {
        return true;
    }
    return objects.some((other) => other !== target && !other.open && overlaps(other.box, target.box));
}

export function sweep({ from, to, driver, objects }: Travel): TravelResult {
    const dx = to.x - from.x, dz = to.z - from.z, turn = to.yaw - from.yaw;
    // Bound even the outer corner's travel to less than one painted cell per sample.
    const cornerTravel = Math.hypot(dx, dz) + Math.abs(turn) * Math.hypot(from.width, from.depth) / 2;
    const steps = Math.max(1, Math.ceil(cornerTravel / stride));
    const contacts = new Set<PlayObject>();
    const active = objects.filter((object) => object !== driver && !object.open);
    const path: Footprint[] = [];
    let box = from;
    let stopped = false;
    for (let i = 1; i <= steps; i++) {
        const candidate = {
            ...from,
            x: from.x + dx * i / steps,
            z: from.z + dz * i / steps,
            yaw: from.yaw + turn * i / steps
        };
        if (
            !onGround(candidate) ||
            active.some((object) => object.item.solid && intersects(candidate, object.box, !driver))
        ) {
            stopped = true;
            break;
        }
        box = candidate;
        path.push(box);
    }
    if (!path.length) {
        path.push(from);
    }
    const reach = { ...box, width: box.width + 2 * stride, depth: box.depth + 2 * stride };
    for (const object of active) {
        const touched = object.item.solid
            ? driver ? overlaps(reach, object.box) : computeDistance(box, object.box) < radius + stride
            : path.some((point) => intersects(point, object.box, !driver));
        if (touched) {
            contacts.add(object);
        }
    }
    return { box, contacts, stopped };
}

export function resolveExit(driver: PlayObject, objects: readonly PlayObject[]): Footprint | undefined {
    const { x, z, width, depth, yaw } = driver.box;
    const right = width / 2 + radius + 0.05;
    const back = depth / 2 + radius + 0.05;
    for (const [dx, dz] of [[right, 0], [-right, 0], [0, back], [0, -back]]) {
        const exit = walkingFootprint({
            x: x + dx * Math.cos(yaw) + dz * Math.sin(yaw),
            z: z - dx * Math.sin(yaw) + dz * Math.cos(yaw)
        });
        if (
            onGround(exit) &&
            !objects.some((object) => !object.open && object.item.solid && intersects(exit, object.box, true))
        ) {
            return exit;
        }
    }
}

export function computeDistance(point: GroundPoint, box: Footprint) {
    const local = toLocal(point, box);
    return Math.hypot(Math.max(0, Math.abs(local.x) - box.width / 2), Math.max(0, Math.abs(local.z) - box.depth / 2));
}

export function toLocal(point: GroundPoint, box: Footprint): GroundPoint {
    const dx = point.x - box.x, dz = point.z - box.z;
    return { x: dx * Math.cos(box.yaw) - dz * Math.sin(box.yaw), z: dx * Math.sin(box.yaw) + dz * Math.cos(box.yaw) };
}
