import { describe, expect, it } from 'vitest';

import type { PlayerLoadoutState, PlayerVitalsState } from '@ar-eye-hunter/arena-contracts.ts';
import { createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import { createInitialLoadoutState } from '@ar-eye-hunter/arena-weapons.ts';
import { createInitialArenaState, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

const PLAYER = 'player-session';
const PICKED_AT_EPOCH_MS = 1_800_000_000_000;
const INITIAL = createInitialLoadoutState();
const PICKED: PlayerLoadoutState = { weaponKind: 'rail-lance', tier: 3, pickedAtEpochMs: PICKED_AT_EPOCH_MS };

describe('the order of a pickup and a pose', () => {
    it.each<[string, PlayerLoadoutState]>([
        ['with the first weapon', INITIAL],
        ['with an earlier pickup', { weaponKind: 'spread-shot', tier: 2, pickedAtEpochMs: PICKED_AT_EPOCH_MS - 5_000 }]
    ])('keeps the pickup when an older pose arrives %s, and takes where the player was', (_, loadout) => {
        expect(receivePose(loadout)).toMatchObject({ loadout: PICKED, position: [11, 1.72, 0] });
    });

    it('keeps it when the player last returned before the pickup', () => {
        const vitals = { ...createInitialVitalsState(), respawnedAtEpochMs: PICKED_AT_EPOCH_MS - 1 };
        expect(receivePose(INITIAL, vitals).loadout).toEqual(PICKED);
    });

    it('takes the first weapon when the player has returned after the pickup', () => {
        const vitals = { ...createInitialVitalsState(), deaths: 1, respawnedAtEpochMs: PICKED_AT_EPOCH_MS + 1 };
        expect(receivePose(INITIAL, vitals).loadout).toEqual(INITIAL);
    });

    it('takes a later pickup', () => {
        const later = { ...PICKED, weaponKind: 'spread-shot', pickedAtEpochMs: PICKED_AT_EPOCH_MS + 1 } as const;
        expect(receivePose(later).loadout).toEqual(later);
    });
});

/** The player of an arena that holds the pickup, after one more pose of that player. */
function receivePose(loadout: PlayerLoadoutState, vitals: PlayerVitalsState = createInitialVitalsState()) {
    const held = { ...createPlayerPoseFixture(PLAYER, 10, PICKED_AT_EPOCH_MS), loadout: PICKED };
    const arena = upsertPlayerPose(createInitialArenaState(44, PICKED_AT_EPOCH_MS), held, PICKED_AT_EPOCH_MS);
    const pose = { ...createPlayerPoseFixture(PLAYER, 11, PICKED_AT_EPOCH_MS), loadout, vitals };
    return upsertPlayerPose(arena, pose, PICKED_AT_EPOCH_MS + 40).players[0]!;
}
