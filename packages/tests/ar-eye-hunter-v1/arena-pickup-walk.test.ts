import { describe, expect, it } from 'vitest';

import type { Vec3Tuple } from '../../../packages/ar-eye-hunter/arena-contracts.ts';
import {
    createInitialPlayerState,
    EMPTY_INPUT,
    stepLocalPlayer
} from '../../../packages/ar-eye-hunter/arena-player-state.ts';
import {
    createInitialArenaState,
    findPickupNearPlayer,
    hydrateArenaSnapshot,
    stepArenaWorld,
    toArenaSnapshot,
    upsertPlayerPose
} from '../../../packages/ar-eye-hunter/simulation.ts';
import {
    computePickupWalkPlace,
    SPRINT_DISTANCE,
    toWalkKeys,
    toWalkTaps,
    type ObservedPose,
    type WalkKey
} from '../../../tests/playwright/ar-eye-hunter/compute-pickup-walk.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

/** A hosted runner can draw this slowly, and one frame moves a player by at most 50 ms of time. */
const SLOW_FRAME_MS = 500;
/** Before the arena's enemies eliminate a guest: 86 s after the start of the walk at the earliest in runs at two frames. */
const WALK_LIMIT_MS = 80_000;
/** A page this slow answers the browser test only every few frames, and does what its keys say until then. */
const LOOK_INTERVAL_MS = 2_000;
/** The walk starts once both players are signed in and the arena has a director. */
const WALK_STARTS_MS = [5_000, 15_000, 25_000, 35_000, 45_000];
/** A new player's place, and the places where an eliminated one returns. */
const START_PLACES = createInitialArenaState(undefined, 0).layout.spawnPoints;

interface SlowWalk {
    readonly startsAtMs: number;
    readonly startPlace: Vec3Tuple;
    /** When the director's page takes the arena over again, which starts its count of drops anew. */
    readonly renewedAtMs: number;
}

describe('the walk onto a pickup', () => {
    it('meets a drop in time on a page that draws two frames a second, wherever and whenever it starts', () => {
        expect(readLateWalks(() => Infinity)).toEqual([]);
    });

    it('meets a drop in time when the count of drops starts anew on the way', () => {
        expect(readLateWalks((startsAtMs) => startsAtMs + 15_000)).toEqual([]);
    });
});

function readLateWalks(toRenewedAtMs: (startsAtMs: number) => number): readonly SlowWalk[] {
    return START_PLACES
        .flatMap((startPlace) => WALK_STARTS_MS.map((startsAtMs) => ({ startsAtMs, startPlace, renewedAtMs: toRenewedAtMs(startsAtMs) })))
        .filter((walk) => !meetsPickup(walk));
}

/** Whether the guest stands on a pickup with another weapon within the limit, by the game's own drops, steps and reach. */
function meetsPickup({ startsAtMs, startPlace, renewedAtMs }: SlowWalk): boolean {
    let arena = createInitialArenaState(undefined, 0);
    let player = { ...createInitialPlayerState(0), position: startPlace };
    let place: Vec3Tuple | undefined;
    let heldUntilMs: ReadonlyMap<WalkKey, number> = new Map();
    for (let now = 0; now <= startsAtMs + WALK_LIMIT_MS; now += SLOW_FRAME_MS) {
        const pose = {
            ...createPlayerPoseFixture('guest', now / SLOW_FRAME_MS, now),
            position: player.position,
            rotation: [player.pitch, player.yaw, 0],
            loadout: player.loadout
        } as const;
        arena = upsertPlayerPose(stepArenaWorld(arena, now), pose, now);
        if (now === renewedAtMs) {
            arena = hydrateArenaSnapshot(toArenaSnapshot(arena, 'room', now));
        }
        if (now < startsAtMs) {
            continue;
        }
        const pickup = findPickupNearPlayer(arena, 'guest', now);
        if (pickup !== undefined && pickup.weaponKind !== pose.loadout.weaponKind) {
            return true;
        }
        if ((now - startsAtMs) % LOOK_INTERVAL_MS === 0) {
            place = computePickupWalkPlace({
                arena: toArenaSnapshot(arena, 'room', now),
                pose,
                frameMs: SLOW_FRAME_MS,
                nowEpochMs: now,
                heldPlace: place
            });
            heldUntilMs = place === undefined ? new Map() : toHeldKeys(pose, place, now);
        }
        const keys = [...heldUntilMs].flatMap(([key, untilMs]) => now < untilMs ? [key] : []);
        const input = {
            ...EMPTY_INPUT,
            moveX: Number(keys.includes('KeyD')) - Number(keys.includes('KeyA')),
            moveZ: Number(keys.includes('KeyW')) - Number(keys.includes('KeyS')),
            sprint: keys.includes('ShiftLeft')
        };
        player = stepLocalPlayer({ player, input, dtMs: SLOW_FRAME_MS, nowEpochMs: now });
    }
    return false;
}

/** The keys the browser test holds until its next look, or only taps close to the place. */
function toHeldKeys(pose: ObservedPose, place: Vec3Tuple, now: number): ReadonlyMap<WalkKey, number> {
    const distance = Math.hypot(place[0] - pose.position[0], place[2] - pose.position[2]);
    return distance > SPRINT_DISTANCE
        ? new Map(toWalkKeys(pose, place).map((key) => [key, Infinity]))
        : new Map(toWalkTaps(pose, place, SLOW_FRAME_MS).map(({ key, holdMs }) => [key, now + holdMs]));
}
