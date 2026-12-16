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
import { suspendedBox, type Hoist } from './physics/mobile-crane.ts';
import { transportTools } from './physics/transport-contact.ts';
import type { Grip } from './physics/transports.ts';
import type { RainbowBridge } from './rainbow-bridge.ts';
import { resolveSwimHeading } from './swim-heading.ts';

const gateLift = GRID_SIZE * BLOCK_SIZE + 1;

export class PlayObject {
    readonly item: WorldObject;
    readonly submarine: boolean;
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
    grip?: Grip;
    settling = false;
    readonly tools: ReturnType<typeof transportTools>;
    readonly mobileHooks: ReturnType<typeof transportTools>;
    load?: PlayObject;
    hoist?: Hoist;
    delivered?: PlayObject;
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

    constructor(item: WorldObject, submarine = false) {
        this.submarine = submarine;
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
        this.tools = transportTools(item, volume);
        this.mobileHooks = this.tools.filter((tool) =>
            tool.clip.transport?.kind === 'Gripper' &&
            item.parts?.some((part) => part.id === tool.id && part.ability === 'Manual')
        );
        this.bounds = occupiedBounds({ ...volume, count: count || volume.count }, item.scale, facesRight);
    }
}

export interface PlaySpace {
    readonly rainbowBridge?: RainbowBridge;
    readonly walkingFrom?: Footprint;
    readonly inventions?: boolean;
    readonly diving?: boolean;
    readonly terrain?: Terrain;
    readonly floor?: number;
    readonly objects: readonly PlayObject[];
    readonly walkers: readonly (Footprint & { readonly elevation: number; })[];
    readonly altitude?: number;
    readonly occupied: ReadonlySet<PlayObject>;
}

const radius = 0.32;
export const collisionStride = BLOCK_SIZE / 3;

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

export function intersects(body: Footprint, box: Footprint, walking: boolean) {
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
        if (
            object === platform || object.open || object.broken || object.heldBy ||
            (object.carrier && !object.grip && object.carrier.load !== object)
        ) {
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
    if (driver.load) {
        space = { ...space, objects: space.objects.filter((other) => other !== driver.load) };
        if (!clearDeck(candidate, driver, space)) {
            return false;
        }
    }
    if (!surfaceAllows(driver, candidate, space)) {
        return false;
    }
    const afloat = !space.terrain && !onGround(candidate) &&
        (driver.material === 'Wood' || driver.item.abilities?.enabled.includes('Float') === true);
    return !blocked(candidate, space, {
        diving: driver.submarine,
        altitude: driver.altitude,
        height: driver.bounds.height,
        bottom: driver.bottom,
        afloat
    });
}

export function clearLanding(driver: PlayObject, space: PlaySpace) {
    const free = { ...space, objects: space.objects.filter((other) => other !== driver.load) };
    return clearDeck(driver.box, driver, free) &&
        !obstructed({
            body: driver.box,
            space: free,
            feet: driver.bottom,
            height: driver.bounds.height,
            driving: true
        });
}

function clearDeck(candidate: Footprint, driver: PlayObject, space: PlaySpace) {
    const cargo = driver.load;
    if (!cargo) {
        return true;
    }
    const floor = space.terrain ? supportAt({ world: space.terrain, point: candidate, feet: driver.floor }) : 0;
    const rise = (floor ?? driver.floor) - driver.floor;
    if (driver.hoist) {
        const body = suspendedBox(candidate, cargo, driver.hoist);
        const feet = driver.elevation + driver.hoist.height +
            (driver.altitude > 0 ? Math.max(0, rise - driver.altitude) : rise);
        if (feet < -1e-8 && !space.terrain) {
            return false;
        }
        if (space.terrain && groundLevel(space.terrain, body) > feet + 1e-8) {
            return false;
        }
        if (!space.terrain && (Math.abs(body.x) > 18 || body.z > 18 || body.z < -42)) {
            return false;
        }
        return !blocked(body, space, { altitude: 1, bottom: feet, height: cargo.bounds.height });
    }
    const bottom = driver.deck + (driver.altitude > 0 ? Math.max(-driver.altitude, rise) : rise);
    return !obstructed({
        body: { ...cargo.box, x: candidate.x, z: candidate.z },
        space,
        feet: bottom,
        height: cargo.bounds.height,
        driving: true,
        platform: driver
    });
}

export function touchesSolid(box: Footprint, target: Footprint, driving: boolean) {
    if (!driving) {
        return computeDistance(box, target) < radius + collisionStride;
    }
    const reach = { ...box, width: box.width + 2 * collisionStride, depth: box.depth + 2 * collisionStride };
    return overlaps(reach, target);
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
