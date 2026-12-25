import { describe, expect, it } from 'vitest';

import type { ArenaSimulationState, PlayerVitalsState } from '@ar-eye-hunter/arena-contracts.ts';
import { startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import {
    createInitialArenaState,
    hydrateArenaSnapshot,
    PLAYER_RESPAWN_MS,
    respawnArenaPlayers,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

const PLAYER = 'player-session';
const ELIMINATED_AT_EPOCH_MS = 1_800_000_000_000;
const RETURNS_AT_EPOCH_MS = ELIMINATED_AT_EPOCH_MS + PLAYER_RESPAWN_MS;
const ALIVE: PlayerVitalsState = { health: 100, maxHealth: 100, kills: 0, deaths: 2 };
const ELIMINATED: PlayerVitalsState = { ...ALIVE, health: 0, deaths: 3, deadUntilEpochMs: RETURNS_AT_EPOCH_MS };

describe('the order of an elimination and a pose', () => {
    it('keeps the elimination when the pose is older, and takes where the player was', () => {
        const next = receivePose(createEliminatedArena(), ALIVE, ELIMINATED_AT_EPOCH_MS + 40);
        expect(next.players).toMatchObject([{ vitals: ELIMINATED, position: [9, 1.72, 9], seq: 11 }]);
    });

    it('keeps it on the page that directs next', () => {
        const taken = hydrateArenaSnapshot(toArenaSnapshot(createEliminatedArena(), 'arena', ELIMINATED_AT_EPOCH_MS));
        const next = receivePose(taken, ALIVE, ELIMINATED_AT_EPOCH_MS + 40);
        expect(next.players[0].vitals).toEqual(ELIMINATED);
    });

    it('keeps it when the next match starts meanwhile', () => {
        const intent = { matchId: 'next', directorSessionId: 'host', durationMs: 300_000, sentAtEpochMs: ELIMINATED_AT_EPOCH_MS } as const;
        const started = startArenaMatch(createEliminatedArena(), intent, ELIMINATED_AT_EPOCH_MS);
        expect(started.accepted).toBe(true);
        expect(receivePose(started.state, ALIVE, ELIMINATED_AT_EPOCH_MS + 40).players[0].vitals).toEqual(ELIMINATED);
    });

    it('takes the return that the player\'s own page reached first', () => {
        const back = { ...ELIMINATED, health: 100, deadUntilEpochMs: undefined, respawnedAtEpochMs: RETURNS_AT_EPOCH_MS };
        expect(receivePose(createEliminatedArena(), back, RETURNS_AT_EPOCH_MS).players[0].vitals).toEqual(back);
    });

    it('brings back a player whose page was reloaded and has counted no elimination yet', () => {
        const reloaded = { ...ALIVE, deaths: 0 };
        const waiting = receivePose(createEliminatedArena(), reloaded, ELIMINATED_AT_EPOCH_MS + 500);
        const returned = respawnArenaPlayers(waiting, RETURNS_AT_EPOCH_MS);
        expect(returned.players[0].vitals).toMatchObject({ health: 100, deaths: 3 });
        expect(receivePose(returned, reloaded, RETURNS_AT_EPOCH_MS + 40).players[0].vitals).toEqual(reloaded);
    });
});

function createEliminatedArena(): ArenaSimulationState {
    const pose = { ...createPlayerPoseFixture(PLAYER, 10, ELIMINATED_AT_EPOCH_MS), vitals: ELIMINATED };
    return upsertPlayerPose(createInitialArenaState(44, ELIMINATED_AT_EPOCH_MS), pose, ELIMINATED_AT_EPOCH_MS);
}

function receivePose(state: ArenaSimulationState, vitals: PlayerVitalsState, nowEpochMs: number): ArenaSimulationState {
    const seq = (state.players[0]?.seq ?? 0) + 1;
    return upsertPlayerPose(state, { ...createPlayerPoseFixture(PLAYER, seq, nowEpochMs), position: [9, 1.72, 9], vitals }, nowEpochMs);
}
