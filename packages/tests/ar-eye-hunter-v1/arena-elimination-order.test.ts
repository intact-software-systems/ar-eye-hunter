import { describe, expect, it } from 'vitest';

import type { ArenaSimulationState, PlayerVitalsState } from '@ar-eye-hunter/arena-contracts.ts';
import { startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import {
    applyArenaRematchCommand,
    type ArenaRematchRefusal,
    type ArenaRematchResult
} from '@ar-eye-hunter/arena-rematch.ts';
import {
    createInitialArenaState,
    hydrateArenaSnapshot,
    PLAYER_RESPAWN_MS,
    respawnArenaPlayers,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import { Either } from '@shared/resilience/Either.ts';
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

    it('keeps it in an arena that another page takes over from a snapshot', () => {
        const sent = JSON.stringify(toArenaSnapshot(createEliminatedArena(), 'arena', ELIMINATED_AT_EPOCH_MS));
        const next = receivePose(hydrateArenaSnapshot(JSON.parse(sent)), ALIVE, ELIMINATED_AT_EPOCH_MS + 40);
        expect(next.players[0].vitals).toEqual(ELIMINATED);
    });

    it('keeps it when the rematch starts meanwhile', () => {
        const rematch = startRematch(createEliminatedArena());
        expect(rematch.match).toMatchObject({ status: 'active', durationMs: 60_000 });
        expect(receivePose(rematch, ALIVE, ELIMINATED_AT_EPOCH_MS + 40).players[0].vitals).toEqual(ELIMINATED);
    });

    it('takes the return that the player\'s own page reached first', () => {
        const back = { ...ELIMINATED, health: 100, deadUntilEpochMs: undefined, respawnedAtEpochMs: RETURNS_AT_EPOCH_MS };
        expect(receivePose(createEliminatedArena(), back, RETURNS_AT_EPOCH_MS).players[0].vitals).toEqual(back);
    });

    it.each([
        ['during the wait', ELIMINATED],
        ['before the elimination', ALIVE]
    ])('keeps the return and its place when a pose sent %s arrives after it', (_, vitals) => {
        const returned = respawnArenaPlayers(createEliminatedArena(), RETURNS_AT_EPOCH_MS);
        expect(returned.players[0].vitals).toMatchObject({ health: 100, deaths: 3 });
        expect(receivePose(returned, vitals, RETURNS_AT_EPOCH_MS + 40).players).toEqual(returned.players);
    });

    it('takes a second elimination right after the return, and drops what was sent before the return', () => {
        const returned = respawnArenaPlayers(createEliminatedArena(), RETURNS_AT_EPOCH_MS);
        const again = { ...returned.players[0].vitals, health: 0, deaths: 4, deadUntilEpochMs: RETURNS_AT_EPOCH_MS + 2_000 };
        const twice = { ...returned, players: [{ ...returned.players[0], vitals: again }] };
        for (const vitals of [ALIVE, ELIMINATED, again]) {
            expect(receivePose(twice, vitals, RETURNS_AT_EPOCH_MS + 40).players[0].vitals).toEqual(again);
        }
    });

    it('still brings the player back when their page was reloaded and numbers its poses from 1', () => {
        const pose = { ...createPlayerPoseFixture(PLAYER, 1, ELIMINATED_AT_EPOCH_MS + 500), vitals: { ...ALIVE, deaths: 0 } };
        const waiting = upsertPlayerPose(createEliminatedArena(), pose, ELIMINATED_AT_EPOCH_MS + 500);
        expect(waiting.players[0].vitals).toEqual(ELIMINATED);
        expect(respawnArenaPlayers(waiting, RETURNS_AT_EPOCH_MS).players[0].vitals).toMatchObject({ health: 100, deaths: 3 });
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

/** The rematch that the player readied for, started from their completed match. */
function startRematch(arena: ArenaSimulationState): ArenaSimulationState {
    const start = { matchId: 'first', directorSessionId: PLAYER, durationMs: 60_000, sentAtEpochMs: ELIMINATED_AT_EPOCH_MS } as const;
    const first = startArenaMatch(arena, start, ELIMINATED_AT_EPOCH_MS).state;
    const participants = [{ sessionId: PLAYER, participationKey: 'key' }];
    const authority = { nowEpochMs: ELIMINATED_AT_EPOCH_MS, leaderSessionId: PLAYER, participants };
    const command = { sessionId: PLAYER, completedGameId: 'first', settingsKey: 'duration:60000:0' };
    return applyArenaRematchCommand(
        { ...first, match: { ...first.match!, status: 'complete' } },
        { ...command, kind: 'ready', ready: true, participationKey: 'key' },
        authority
    )
        .flatMap<ArenaRematchRefusal, ArenaRematchResult>(
            Either.ofLeft,
            (ready) => applyArenaRematchCommand(ready.state, { ...command, kind: 'start' }, authority)
        )
        .fold((refusal) => expect.fail(refusal.message), (started) => started.state);
}
