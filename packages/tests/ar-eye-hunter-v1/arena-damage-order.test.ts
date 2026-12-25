import { describe, expect, it } from 'vitest';

import type { ArenaSimulationState, EyeAttackCue, PlayerVitalsState } from '@ar-eye-hunter/arena-contracts.ts';
import { startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import {
    createInitialArenaState,
    hydrateArenaSnapshot,
    PLAYER_RESPAWN_MS,
    resolveEyeAttackCue,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

const PLAYER = 'player-session';
const HIT_AT_EPOCH_MS = 1_800_000_000_000;
const UNHURT: PlayerVitalsState = { health: 100, maxHealth: 100, kills: 0, deaths: 0 };

describe('the order of a hit and a pose', () => {
    it('keeps the damage when an older pose arrives after it', () => {
        const hurt = hit(createArena(UNHURT), HIT_AT_EPOCH_MS);
        expect(healthOf(hurt)).toBe(90);
        expect(healthOf(receivePose(hurt, UNHURT))).toBe(90);
    });

    it('keeps both of two hits in one frame when a pose from between them arrives after both', () => {
        const first = hit(createArena(UNHURT), HIT_AT_EPOCH_MS);
        const both = hit(first, HIT_AT_EPOCH_MS);
        expect(healthOf(receivePose(both, first.players[0].vitals))).toBe(80);
    });

    it('takes a pose that was sent after the damage', () => {
        const hurt = hit(createArena(UNHURT), HIT_AT_EPOCH_MS);
        const next = receivePose(hurt, hurt.players[0].vitals);
        expect(next.players[0]).toMatchObject({ vitals: { health: 90 }, position: [9, 1.72, 9], seq: 11 });
    });

    it('takes a pose that was sent after the player came back', () => {
        const hurt = { ...UNHURT, health: 0, deaths: 1, deadUntilEpochMs: HIT_AT_EPOCH_MS + PLAYER_RESPAWN_MS };
        const back = { ...UNHURT, deaths: 1, respawnedAtEpochMs: HIT_AT_EPOCH_MS + PLAYER_RESPAWN_MS };
        expect(receivePose(createArena(hurt), back).players[0].vitals).toEqual(back);
    });

    it('keeps the damage when the next match starts before the older pose arrives', () => {
        const hurt = hit(createArena(UNHURT), HIT_AT_EPOCH_MS);
        const intent = { matchId: 'next', directorSessionId: 'host', durationMs: 300_000, sentAtEpochMs: HIT_AT_EPOCH_MS } as const;
        const started = startArenaMatch(hurt, intent, HIT_AT_EPOCH_MS);
        expect(started.accepted).toBe(true);
        expect(healthOf(receivePose(started.state, UNHURT))).toBe(90);
    });

    it('keeps the damage on the page that directs next when an older pose arrives there', () => {
        const hurt = hit(createArena(UNHURT), HIT_AT_EPOCH_MS);
        const taken = hydrateArenaSnapshot(toArenaSnapshot(hurt, 'arena', HIT_AT_EPOCH_MS));
        expect(healthOf(receivePose(taken, UNHURT))).toBe(90);
    });

    it('keeps the damage when a pose from before the last return arrives after it', () => {
        const back = { ...UNHURT, deaths: 1, respawnedAtEpochMs: HIT_AT_EPOCH_MS - 5_000 };
        expect(healthOf(receivePose(hit(createArena(back), HIT_AT_EPOCH_MS), UNHURT))).toBe(90);
    });
});

function createArena(vitals: PlayerVitalsState): ArenaSimulationState {
    const arena = { ...createInitialArenaState(44, HIT_AT_EPOCH_MS), attacks: [] };
    return upsertPlayerPose(arena, { ...createPlayerPoseFixture(PLAYER, 10, HIT_AT_EPOCH_MS), position: [0, 1.72, 5], vitals }, HIT_AT_EPOCH_MS);
}

function hit(state: ArenaSimulationState, nowEpochMs: number): ArenaSimulationState {
    const player = state.players[0];
    const cue: EyeAttackCue = {
        id: `cue-${state.revision}`,
        targetId: state.targets[0].id,
        targetSessionId: PLAYER,
        origin: [player.position[0], player.position[1], player.position[2] + 3],
        aimPoint: player.position,
        damage: 10,
        range: 20,
        coneRadians: 0.2,
        startsAtEpochMs: nowEpochMs - 500,
        firesAtEpochMs: nowEpochMs,
        expiresAtEpochMs: nowEpochMs + 500,
        revision: state.revision + 1
    };
    return resolveEyeAttackCue({ ...state, attacks: [cue] }, cue, nowEpochMs).state;
}

function receivePose(state: ArenaSimulationState, vitals: PlayerVitalsState): ArenaSimulationState {
    const pose = { ...createPlayerPoseFixture(PLAYER, state.players[0].seq + 1, HIT_AT_EPOCH_MS + 40), vitals };
    return upsertPlayerPose(state, { ...pose, position: [9, 1.72, 9] }, HIT_AT_EPOCH_MS + 40);
}

function healthOf(state: ArenaSimulationState): number {
    return state.players[0].vitals.health;
}
