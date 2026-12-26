import { describe, expect, it } from 'vitest';

import {
    createInitialPlayerState,
    EMPTY_INPUT,
    stepLocalPlayer
} from '../../../packages/ar-eye-hunter/arena-player-state.ts';
import {
    createInitialArenaState,
    findPickupNearPlayer,
    stepArenaWorld,
    upsertPlayerPose
} from '../../../packages/ar-eye-hunter/simulation.ts';
import { PICKUP_WALK_PLACE, toWalkKeys } from '../../../tests/playwright/ar-eye-hunter/arena-pickup-walk.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

/** A hosted runner can draw this slowly, and one frame moves a player by at most 50 ms of time. */
const SLOW_FRAME_MS = 500;
/** Before the arena's enemies eliminate a guest: 86 s after the start of the walk at the earliest in runs at two frames. */
const WALK_LIMIT_MS = 80_000;
/** The walk starts once both players are signed in and the arena has a director. */
const WALK_STARTS_MS = Array.from({ length: 41 }, (_, index) => 5_000 + index * 1_000);

describe('the walk onto a pickup', () => {
    it('meets a drop in time on a page that draws two frames a second, whenever it starts', () => {
        const late = WALK_STARTS_MS.map((startsAtMs) => ({ startsAtMs, walkMs: walkSlowly(startsAtMs) }))
            .filter(({ walkMs }) => walkMs === undefined);
        expect(late).toEqual([]);
    });
});

/** The time until the guest stands on a pickup, by the game's own drops, steps and reach; undefined past the limit. */
function walkSlowly(startsAtMs: number): number | undefined {
    let arena = createInitialArenaState(undefined, 0);
    let player = createInitialPlayerState(0);
    for (let now = 0; now <= startsAtMs + WALK_LIMIT_MS; now += SLOW_FRAME_MS) {
        const pose = {
            ...createPlayerPoseFixture('guest', now / SLOW_FRAME_MS, now),
            position: player.position,
            rotation: [player.pitch, player.yaw, 0]
        } as const;
        arena = upsertPlayerPose(stepArenaWorld(arena, now).state, pose, now);
        if (now < startsAtMs) {
            continue;
        }
        if (findPickupNearPlayer(arena, 'guest', now)) {
            return now - startsAtMs;
        }
        const keys = toWalkKeys(pose, PICKUP_WALK_PLACE);
        const input = {
            ...EMPTY_INPUT,
            moveX: Number(keys.includes('KeyD')) - Number(keys.includes('KeyA')),
            moveZ: Number(keys.includes('KeyW')) - Number(keys.includes('KeyS')),
            sprint: keys.includes('ShiftLeft')
        };
        player = stepLocalPlayer({ player, input, dtMs: SLOW_FRAME_MS, nowEpochMs: now });
    }
    return undefined;
}
