import { abilityRules } from '../abilities/ability.ts';
import { computeTravelSize } from '../abilities/travel-parts.ts';
import {
    BLOCK_SIZE,
    blockCenter,
    computeSize,
    computeVolume,
    GRID_SIZE
} from '../drawing/extrusion.ts';
import { fishProfile } from '../drawing/fish-profile.ts';
import { animationRules } from '../parts/animation-rules.ts';
import type { ObjectPart } from '../parts/part-selection.ts';
import type { Terrain } from '../terrain/landscapes.ts';
import {
    supportedTravel,
    surfaceAllows,
    type VehicleTravel
} from '../terrain/travel-surface.ts';
import { groundLevel, supportAt } from '../terrain/voxel-world.ts';
import { COVE_GROUND, SPAWN } from '../world/cove.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import {
    computeFootprint,
    onGround,
    overlaps,
    type Footprint
} from '../world/footprint.ts';
import { materialFor, physicsFor } from './material-physics.ts';
import { occupiedBounds, type OccupiedBounds } from './occupied-bounds.ts';
import type { Participant } from './participant.ts';
import { resolveSwimHeading } from './swim-heading.ts';

const gateLift = GRID_SIZE * BLOCK_SIZE + 1;

export class PlayObject {
    readonly item: WorldObject;
    readonly abilityRules;
    readonly material;
    readonly physics;
    readonly mount?: number[];
    readonly cameraTracks: { part: ObjectPart; pivot: number[]; }[] = [];
    broken = false;
    readonly bounds: OccupiedBounds;
    readonly travelSize?: ReturnType<typeof computeTravelSize>;
    private readonly swimYawOffset: number;
    box: Footprint;
    open = false;
    lit = false;
    floor = 0;
    placementHeight: number;
    altitude = 0;
    heldBy = '';
    carrier?: PlayObject;
    waypoint = 0;
    swimTicks = 0;
    groundMetres = 0;
    get flying() {
        return this.altitude >= .1 && !!this.item.abilities?.enabled.includes('Fly');
    }
    breach?: { readonly start: number; readonly altitude: number; pitch: number; };
    readonly animations = new Map<string, number>();
    flashTick = -Infinity;
    modelYaw(boxYaw: number) {
        return boxYaw - this.swimYawOffset;
    }
    driveYaw(boxYaw: number) {
        return this.modelYaw(boxYaw) + this.item.forward * Math.PI / 2;
    }
    get baseElevation() {
        return this.floor + this.placementHeight + this.altitude;
    }
    get elevation() {
        return this.baseElevation + (this.open ? gateLift : 0);
    }
    get deck() {
        return this.bottom + this.bounds.height + (this.travelSize?.clearance ?? 0);
    }
    riderBlocked(point: Footprint, space: PlaySpace) {
        const floor = space.terrain ? supportAt({ world: space.terrain, point, feet: this.floor }) : undefined;
        const elevation = this.deck + ((floor ?? this.floor) - this.floor);
        return obstructed({
            body: walkingFootprint(point),
            space,
            feet: elevation,
            height: 1.8,
            driving: false,
            platform: this
        });
    }
    get bottom() {
        return this.elevation + this.bounds.y - this.bounds.height / 2;
    }

    constructor(item: WorldObject) {
        this.placementHeight = item.height ?? 0;
        this.abilityRules = abilityRules(item);
        this.item = {
            ...item,
            rules: [...structuredClone(item.rules), ...this.abilityRules, ...animationRules(item)]
        };
        const volume = computeVolume(item.sketch);
        if (item.travelDesign) {
            this.travelSize = computeTravelSize(computeSize(volume), item);
        }
        // Swim yaw points along local -X. Recognise the whole sketch before hiding any parts.
        const facesRight = !!item.swim && resolveSwimHeading(item, fishProfile(item.sketch, volume)) === 'Right';
        const footprint = computeFootprint(item, volume);
        this.swimYawOffset = facesRight ? Math.PI : 0;
        this.box = { ...footprint, yaw: footprint.yaw + this.swimYawOffset };
        this.material = materialFor(item);
        this.physics = physicsFor(item);
        const unit = BLOCK_SIZE * (item.scale ?? 1);
        if (item.camera) {
            const block = item.camera.block;
            const part = item.parts?.find((p) => p.blocks.includes(block));
            if (!part?.hidden) {
                this.mount = blockCenter(volume, block).map((value) => value * unit);
                const whole = item.parts?.find((track) => track.whole);
                for (const track of [part, whole]) {
                    if (track) {
                        this.cameraTracks.push({
                            part: track,
                            pivot: blockCenter(volume, track.pivot).map((value) => value * unit)
                        });
                    }
                }
            }
        }
        for (const part of item.parts ?? []) {
            if (part.ability === 'Automatic') {
                this.animations.set(part.id, 0);
            }
            if (part.hidden) {
                for (const block of part.blocks) {
                    volume.cells[block] = 0;
                }
            }
        }
        const count = volume.cells.reduce((n, cell) => n + Number(!!cell), 0);
        if (!count) {
            this.broken = true;
        }
        this.bounds = occupiedBounds({ ...volume, count: count || volume.count }, item.scale, facesRight);
    }
}

export interface PlaySpace {
    readonly inventions?: boolean;
    readonly diving?: boolean;
    readonly terrain?: Terrain;
    readonly floor?: number;
    readonly objects: readonly PlayObject[];
    readonly walkers: readonly (Footprint & { readonly elevation: number; })[];
    readonly altitude?: number;
    readonly occupied: ReadonlySet<PlayObject>;
}

export interface Travel {
    readonly from: Footprint;
    readonly to: Footprint;
    readonly driver: PlayObject | undefined;
    readonly space: PlaySpace;
}
export interface TravelResult {
    readonly box: Footprint;
    readonly contacts: Set<PlayObject>;
    readonly stopped: boolean;
}

const radius = 0.32;
const stride = BLOCK_SIZE / 3;

export function computePlaySpace(
    objects: readonly PlayObject[],
    players: Iterable<Participant>,
    exclude?: Participant
): PlaySpace {
    const walkers = [];
    const occupied = new Set<PlayObject>();
    for (const player of players) {
        if (player === exclude || player.spectating) {
            continue;
        }
        if (player.driver) {
            occupied.add(player.driver);
        }
        else {
            walkers.push({ ...player.pedestrian, elevation: player.floor + player.altitude });
        }
    }
    const obstacles = exclude?.driver ? objects.filter((object) => object !== exclude.driver) : objects;
    return { objects: obstacles, occupied, walkers, altitude: exclude?.altitude };
}

export function walkingFootprint(point: GroundPoint): Footprint {
    return { x: point.x, z: point.z, yaw: 0, width: 2 * radius, depth: 2 * radius };
}

function intersects(body: Footprint, box: Footprint, walking: boolean) {
    return walking ? computeDistance(body, box) < radius : overlaps(body, box);
}

export function blocksTransition(target: PlayObject, space: PlaySpace, opening = false) {
    const height = target.bounds.height;
    const base = target.baseElevation + target.bounds.y - height / 2;
    const destination = opening ? base + gateLift : base;
    if (
        space.walkers.some((point) =>
            intersects(point, target.box, true) &&
            (overlapsWalker(point, base, height) || overlapsWalker(point, destination, height))
        )
    ) {
        return true;
    }
    return space.objects.some((other) => {
        if (other === target || other.broken || !overlaps(other.box, target.box)) {
            return false;
        }
        return space.occupied.has(other) && overlapsHeight(other, base, height) ||
            (opening || target.open) && overlapsHeight(other, destination, height);
    });
}

function overlapsWalker(walker: { elevation: number; }, feet: number, height: number) {
    return feet < walker.elevation + 1.8 - 1e-8 && feet + height > walker.elevation + 1e-8;
}

export function overlapsHeight(object: PlayObject, feet: number, height: number) {
    const bottom = object.bottom;
    return feet < bottom + object.bounds.height - 1e-8 && feet + height > bottom + 1e-8;
}

export function blocked(
    body: Footprint,
    space: PlaySpace,
    travel: false | VehicleTravel
) {
    const driving = !!travel;
    const altitude = typeof travel === 'boolean' ? space.altitude ?? 0 : travel.altitude;
    const height = typeof travel === 'boolean' ? 1.8 : travel.height;
    const feet = travel && travel.bottom !== undefined ? travel.bottom : (space.floor ?? 0) + altitude;
    if (!supportedTravel(body, space, travel)) {
        return true;
    }
    return obstructed({ body, space, feet, height, driving });
}

interface ObstructedInput {
    readonly body: Footprint;
    readonly space: PlaySpace;
    readonly feet: number;
    readonly height: number;
    readonly driving: boolean;
    readonly platform?: PlayObject;
}
function obstructed({ body, space, feet, height, driving, platform }: ObstructedInput) {
    function meetsPlayer(point: Footprint, elevation: number) {
        return overlapsWalker({ elevation }, feet, height) &&
            (driving ? intersects(point, body, true) : Math.hypot(body.x - point.x, body.z - point.z) < 2 * radius);
    }
    for (const walker of space.walkers) {
        if (meetsPlayer(walker, walker.elevation)) {
            return true;
        }
    }
    for (const object of space.objects) {
        if (object === platform || object.open || object.broken || object.heldBy || object.carrier) {
            continue;
        }
        const occupied = space.occupied.has(object);
        if (occupied && object.item.abilities?.rideable && meetsPlayer(object.box, object.deck)) {
            return true;
        }
        if (
            (object.item.solid || occupied) && overlapsHeight(object, feet, height) &&
            intersects(body, object.box, !driving)
        ) {
            return true;
        }
    }
    return false;
}

export interface WalkingPosition {
    readonly point: Footprint;
    readonly floor: number;
}

function resolveLanding(point: Footprint, space: PlaySpace): WalkingPosition | undefined {
    const floor = space.terrain ? groundLevel(space.terrain, point, space.diving) : 0;
    if (!blocked(point, { ...space, floor, altitude: 0 }, false)) {
        return { point, floor };
    }
}

export function resolveSpawn(
    space: PlaySpace,
    origin: GroundPoint = SPAWN,
    lane: 'center' | 'left' | 'right' = 'center'
): WalkingPosition {
    const spacing = 2 * radius + 0.04;
    const startX = origin.x + (lane === 'center' ? 0 : lane === 'left' ? -spacing / 2 : spacing / 2);
    const bank = COVE_GROUND[0];
    const columns = Math.ceil((bank.maxX - bank.minX) / spacing);
    for (let row = 0; row < 2 * (bank.maxZ - bank.minZ) / spacing; row++) {
        const z = origin.z + spacing * Math.ceil(row / 2) * (row % 2 ? -1 : 1);
        for (let col = 0; col < columns; col++) {
            const offset = Math.ceil(col / 2) * (col % 2 ? 1 : -1);
            const x = startX + spacing * offset;
            const landing = resolveLanding(walkingFootprint({ x, z }), space);
            if (landing) {
                return landing;
            }
        }
    }
    if (origin !== SPAWN) {
        return resolveSpawn(space);
    }
    throw new Error('No room for a player on the spawn bank.');
}

export function canAdvance(candidate: Footprint, driver: PlayObject | undefined, space: PlaySpace) {
    if (!space.terrain && (Math.abs(candidate.x) > 18 || candidate.z > 18 || candidate.z < -42)) {
        return false;
    }
    if (!driver) {
        return !blocked(candidate, space, false);
    }
    if (driver.item.abilities?.rideable && space.occupied.has(driver) && driver.riderBlocked(candidate, space)) {
        return false;
    }
    if (!surfaceAllows(driver, candidate, space)) {
        return false;
    }
    const afloat = !space.terrain && !onGround(candidate) &&
        (driver.material === 'Wood' || driver.item.abilities?.enabled.includes('Float') === true);
    return !blocked(candidate, space, {
        altitude: driver.altitude,
        height: driver.bounds.height,
        bottom: driver.bottom,
        afloat
    });
}

export function touchesSolid(box: Footprint, target: Footprint, driving: boolean) {
    if (!driving) {
        return computeDistance(box, target) < radius + stride;
    }
    const reach = { ...box, width: box.width + 2 * stride, depth: box.depth + 2 * stride };
    return overlaps(reach, target);
}

export function availableCargo(body: PlayObject, space: PlaySpace) {
    return body.item.solid && !body.broken && !body.open && !body.heldBy && !body.carrier &&
        !space.occupied.has(body) && !body.item.swim && !space.objects.some((other) => other.carrier === body);
}

// Every member moves by the same small translation. Commit only if the entire chain clears.
function pushCargo({ from, to, driver, space }: Travel) {
    if (
        !driver || !space.inventions || !driver.item.solid || driver.open || driver.broken || driver.heldBy ||
        driver.carrier
    ) {
        return false;
    }
    const dx = to.x - from.x, dz = to.z - from.z;
    if (!dx && !dz) {
        return false;
    }
    const chain = new Map<PlayObject, Footprint>([[driver, to]]);
    for (const [source, box] of chain) {
        for (const other of space.objects) {
            if (
                !chain.has(other) && other.item.cargo === 'Push' &&
                overlapsHeight(other, source.bottom, source.bounds.height) && overlaps(box, other.box) &&
                availableCargo(other, space)
            ) {
                chain.set(other, { ...other.box, x: other.box.x + dx, z: other.box.z + dz });
            }
        }
    }
    if (chain.size === 1) {
        return false;
    }
    const obstacles = space.objects.filter((other) => !chain.has(other));
    for (const [body, box] of chain) {
        if (!canAdvance(box, body, { ...space, objects: obstacles, floor: body.floor })) {
            return false;
        }
        if (body !== driver && overlaps(to, box) && overlapsHeight(body, driver.bottom, driver.bounds.height)) {
            return false;
        }
        if (space.terrain && supportAt({ world: space.terrain, point: box, feet: body.floor }) !== body.floor) {
            return false;
        }
    }
    for (const [body, box] of chain) {
        if (body !== driver) {
            body.box = box;
        }
    }
    return true;
}

export function sweep({ from, to, driver, space }: Travel): TravelResult {
    const dx = to.x - from.x, dz = to.z - from.z, turn = to.yaw - from.yaw;
    // Bound even the outer corner's travel to less than one painted cell per sample.
    const cornerTravel = Math.hypot(dx, dz) + Math.abs(turn) * Math.hypot(from.width, from.depth) / 2;
    const steps = Math.max(1, Math.ceil(cornerTravel / stride));
    const contacts = new Set<PlayObject>();
    const feet = driver?.bottom ?? (space.floor ?? 0) + (space.altitude ?? 0);
    const active = space.objects.filter((object) =>
        !object.open && !object.broken && overlapsHeight(object, feet, driver?.bounds.height ?? 1.8)
    );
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
        if (!canAdvance(candidate, driver, space) && !pushCargo({ from: box, to: candidate, driver, space })) {
            stopped = true;
            break;
        }
        box = candidate;
        path.push(box);
    }
    if (!path.length) {
        path.push(from);
    }
    for (const object of active) {
        const touched = object.item.solid
            ? touchesSolid(box, object.box, !!driver)
            : path.some((point) => intersects(point, object.box, !driver));
        if (touched) {
            contacts.add(object);
        }
    }
    return { box, contacts, stopped };
}

export function resolveExit(driver: PlayObject, space: PlaySpace): WalkingPosition | undefined {
    const { x, z, width, depth, yaw } = driver.box;
    const right = width / 2 + radius + 0.05;
    const back = depth / 2 + radius + 0.05;
    for (const [dx, dz] of [[right, 0], [-right, 0], [0, back], [0, -back]]) {
        const exit = walkingFootprint({
            x: x + dx * Math.cos(yaw) + dz * Math.sin(yaw),
            z: z - dx * Math.sin(yaw) + dz * Math.cos(yaw)
        });
        const landing = resolveLanding(exit, space);
        if (landing) {
            return landing;
        }
    }
}

export function computeDistance(point: GroundPoint, box: Footprint) {
    const local = toLocal(point, box);
    return Math.hypot(Math.max(0, Math.abs(local.x) - box.width / 2), Math.max(0, Math.abs(local.z) - box.depth / 2));
}

function toLocal(point: GroundPoint, box: Footprint): GroundPoint {
    const dx = point.x - box.x, dz = point.z - box.z;
    return { x: dx * Math.cos(box.yaw) - dz * Math.sin(box.yaw), z: dx * Math.sin(box.yaw) + dz * Math.cos(box.yaw) };
}
