import type {
    ArenaPickupState,
    ArenaSnapshot,
    PlayerLoadoutState,
    Vec3Tuple
} from '../../../packages/ar-eye-hunter/arena-contracts.ts';
import {
    createInitialPlayerState,
    EMPTY_INPUT,
    stepLocalPlayer
} from '../../../packages/ar-eye-hunter/arena-player-state.ts';
import {
    createInitialArenaState,
    PICKUP_MIN_INTERVAL_MS,
    spawnWeaponPickup
} from '../../../packages/ar-eye-hunter/simulation.ts';

/** What the plan needs of the arena snapshot a page received from the director. */
export type ObservedArena = Pick<ArenaSnapshot, 'seed' | 'layout' | 'pickups' | 'sentAtEpochMs'>;

export interface ObservedPose {
    readonly position: Vec3Tuple;
    /** Pitch, yaw, roll. */
    readonly rotation: Vec3Tuple;
    readonly loadout: Pick<PlayerLoadoutState, 'weaponKind'>;
    /** Counts the frames the page has drawn. */
    readonly seq: number;
    readonly sentAtEpochMs: number;
}

export interface PickupWalkInput {
    readonly arena: ObservedArena;
    readonly pose: ObservedPose;
    /** How long the page takes to draw one frame. */
    readonly frameMs: number;
    readonly nowEpochMs: number;
    /** The place the player walks to already. */
    readonly heldPlace: Vec3Tuple | undefined;
}

export type WalkKey = 'KeyW' | 'KeyS' | 'KeyA' | 'KeyD' | 'ShiftLeft';

export interface WalkTap {
    readonly key: WalkKey;
    readonly holdMs: number;
}

interface PickupArrival {
    readonly place: Vec3Tuple;
    readonly onPickupAtEpochMs: number;
}

/** Half the horizontal reach of a pickup, so a stop inside it on both axes stands on the pickup. */
const ARRIVAL_DISTANCE = 0.5;
export const SPRINT_DISTANCE = 8;
/** About four minutes of drops. Every place comes up in it more than once. */
const PLANNED_DROPS = 40;
/** What is left of a pickup's time for the claim to reach the director, whose page can draw as slowly. */
const CLAIM_TIME_MS = 3_000;
/** A smaller gain does not turn the player round, or an uneven frame rate would send it back and forth. */
const TURN_GAIN_MS = 5_000;
const LONGEST_WALK_MS = 240_000;
const LONGEST_TAP_MS = 2_000;

/** The keys that move a player at `pose` toward `place`. */
export function toWalkKeys(pose: Pick<ObservedPose, 'position' | 'rotation'>, place: Vec3Tuple): readonly WalkKey[] {
    const { ahead, aside } = toWay(pose, place);
    return [
        ...toAxisKeys(ahead, 'KeyW', 'KeyS'),
        ...toAxisKeys(aside, 'KeyD', 'KeyA'),
        ...(Math.hypot(ahead, aside) > SPRINT_DISTANCE ? ['ShiftLeft'] as const : [])
    ];
}

/** Each direction key with the time that walks its own part of the way, for a stop on the place itself. */
export function toWalkTaps(pose: ObservedPose, place: Vec3Tuple, frameMs: number): readonly WalkTap[] {
    const { ahead, aside } = toWay(pose, place);
    const frameDistance = computeWalkFrameDistance(frameMs);
    const toTap = (key: WalkKey, distance: number): WalkTap => ({
        key,
        holdMs: Math.min(LONGEST_TAP_MS, Math.abs(distance) / frameDistance * frameMs)
    });
    return [
        ...toAxisKeys(ahead, 'KeyW', 'KeyS').map((key) => toTap(key, ahead)),
        ...toAxisKeys(aside, 'KeyD', 'KeyA').map((key) => toTap(key, aside))
    ];
}

/** Forward is `[sin yaw, cos yaw]`, right `[cos yaw, -sin yaw]`. */
function toWay(pose: Pick<ObservedPose, 'position' | 'rotation'>, place: Vec3Tuple): { ahead: number; aside: number; } {
    const [dx, dz] = [place[0] - pose.position[0], place[2] - pose.position[2]];
    const yaw = pose.rotation[1];
    return { ahead: dx * Math.sin(yaw) + dz * Math.cos(yaw), aside: dx * Math.cos(yaw) - dz * Math.sin(yaw) };
}

function toAxisKeys(distance: number, forward: WalkKey, back: WalkKey): readonly WalkKey[] {
    return Math.abs(distance) <= ARRIVAL_DISTANCE ? [] : [distance > 0 ? forward : back];
}

/** How far one frame moves a walking player. The game caps the time of a frame, so a slow page walks slowly. */
function computeWalkFrameDistance(frameMs: number): number {
    const player = { ...createInitialPlayerState(0), position: [0, 0, 0] as const };
    return stepLocalPlayer({ player, input: { ...EMPTY_INPUT, moveZ: 1 }, dtMs: frameMs, nowEpochMs: 0 }).position[2];
}

/**
 * Where the player can stand soonest on a pickup that lies there or is still to come, before it expires. A pickup with
 * the weapon the player holds already does not count, because taking it shows nothing.
 */
export function computePickupWalkPlace(input: PickupWalkInput): Vec3Tuple | undefined {
    const walkMsByPlace = new Map<string, number>();
    const arrivals = [...input.arena.pickups.filter(isFree), ...computeComingPickups(input.arena)]
        .filter(({ weaponKind }) => weaponKind !== input.pose.loadout.weaponKind)
        .flatMap((pickup): readonly PickupArrival[] => {
            const place = pickup.position;
            const walkMs = walkMsByPlace.get(place.join()) ?? computeWalkMs(input, place);
            walkMsByPlace.set(place.join(), walkMs);
            const arrivesAtEpochMs = input.nowEpochMs + walkMs;
            return arrivesAtEpochMs > pickup.expiresAtEpochMs - CLAIM_TIME_MS
                ? []
                : [{ place, onPickupAtEpochMs: Math.max(arrivesAtEpochMs, pickup.spawnedAtEpochMs) }];
        })
        .sort((left, right) => left.onPickupAtEpochMs - right.onPickupAtEpochMs);
    const soonest = arrivals[0];
    const held = arrivals.find(({ place }) => place.join() === input.heldPlace?.join());
    return held !== undefined && held.onPickupAtEpochMs - soonest.onPickupAtEpochMs <= TURN_GAIN_MS
        ? held.place
        : soonest?.place;
}

/**
 * The drops after the newest one, which the game's own rule places and times by their number. The number is read from
 * the newest pickup, because the count starts again when the director's page takes over an arena or renews its hold.
 * A drop of the AI director also uses up a number, at a time nobody can foresee: CI builds without that director.
 */
function computeComingPickups(arena: ObservedArena): readonly ArenaPickupState[] {
    const newest = arena.pickups
        .flatMap((pickup) => {
            const sequence = toDropSequence(pickup);
            return sequence === undefined ? [] : [{ sequence, spawnedAtEpochMs: pickup.spawnedAtEpochMs }];
        })
        .sort((left, right) => right.spawnedAtEpochMs - left.spawnedAtEpochMs)[0];
    const start = { ...createInitialArenaState(arena.seed, arena.sentAtEpochMs), layout: arena.layout };
    let next = newest === undefined
        ? {
            ...start,
            nextPickupSeq: arena.pickups.length,
            nextPickupAtEpochMs: arena.sentAtEpochMs + PICKUP_MIN_INTERVAL_MS
        }
        : spawnWeaponPickup({ ...start, nextPickupSeq: newest.sequence }, newest.spawnedAtEpochMs);
    return Array.from({ length: PLANNED_DROPS }, () => {
        next = spawnWeaponPickup(next, next.nextPickupAtEpochMs);
        return next.pickups[next.pickups.length - 1];
    });
}

/** `spawnWeaponPickup` ends the id of each drop with its number; a pickup of the AI director has none. */
function toDropSequence({ id }: ArenaPickupState): number | undefined {
    const sequence = /^pickup:\d+:(\d+)$/.exec(id)?.[1];
    return sequence === undefined ? undefined : Number(sequence);
}

function isFree(pickup: ArenaPickupState): boolean {
    return pickup.pickedBySessionId === undefined;
}

/** Walks the way with the game's own steps. */
function computeWalkMs({ pose, frameMs }: PickupWalkInput, place: Vec3Tuple): number {
    let player = { ...createInitialPlayerState(0), position: pose.position, yaw: pose.rotation[1] };
    for (let walkMs = 0; walkMs < LONGEST_WALK_MS; walkMs += frameMs) {
        const keys = toWalkKeys({ position: player.position, rotation: pose.rotation }, place);
        if (keys.length === 0) {
            return walkMs;
        }
        const input = {
            ...EMPTY_INPUT,
            moveX: Number(keys.includes('KeyD')) - Number(keys.includes('KeyA')),
            moveZ: Number(keys.includes('KeyW')) - Number(keys.includes('KeyS')),
            sprint: keys.includes('ShiftLeft')
        };
        player = stepLocalPlayer({ player, input, dtMs: frameMs, nowEpochMs: walkMs });
    }
    return Infinity;
}
