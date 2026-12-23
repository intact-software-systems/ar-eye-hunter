import type {
    ArenaMatchState,
    ArenaSnapshot,
    PlayerArenaState
} from '@ar-eye-hunter/arena-contracts.ts';
import { createInitialArenaState, toArenaSnapshot } from '@ar-eye-hunter/simulation.ts';
import {
    describe,
    expect,
    it
} from 'vitest';
import { ArenaSceneState } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-state.ts';

const STARTED_AT = 2_000;
const ENDS_AT = 62_000;
const initial = createInitialArenaState(44, 1_000);
const host: ArenaSceneState.Authority = {
    roomId: 'arena',
    sessionId: 'alice',
    epoch: 1,
    local: true,
    fresh: true,
    freshUntilEpochMs: Infinity
};
const connectedClock = { compareDeadline: () => 'before' as const };
const guest: ArenaSceneState.Authority = { ...host, local: false };
const alice = createPlayer('alice', { score: 10 });
const bob = createPlayer('bob', { score: 191, kills: 3, deaths: 2 });
const nothing = { sessionId: 'bob', scoreDelta: 0, killsDelta: 0, deathsDelta: 0 };
const bobsResult = { sessionId: 'bob', scoreDelta: 191, killsDelta: 3, deathsDelta: 2 };

describe('the score of a player who is not in the arena when the match ends (D1245)', () => {
    it.each([
        { pose: 'last pose 20 s before the end', posedAt: ENDS_AT - 20_000, expected: bobsResult },
        { pose: 'last pose at the end', posedAt: ENDS_AT, expected: bobsResult },
        { pose: 'last pose more than 20 s before the end', posedAt: ENDS_AT - 20_001, expected: nothing }
    ])('$pose', ({ posedAt, expected }) => {
        const scene = new ArenaSceneState(initial, connectedClock);
        show(scene, createSnapshot([alice, bob]), posedAt - 1_000);
        show(scene, createSnapshot([alice, bob]), posedAt);
        show(scene, createSnapshot([alice]), posedAt + 100);
        scene.advance(ENDS_AT + 1_000);
        expect(getResult(scene, 'bob')).toMatchObject(expected);
    });

    it('is not kept because the page paused, or held no arena, while the player left', () => {
        const paused = new ArenaSceneState(initial, connectedClock);
        show(paused, createSnapshot([alice, bob]), 12_000);
        paused.advance(61_000);
        show(paused, createSnapshot([alice]), ENDS_AT);
        expect(getResult(paused, 'bob')).toMatchObject(nothing);
        const cleared = new ArenaSceneState(initial, connectedClock);
        show(cleared, createSnapshot([alice, bob]), 12_000);
        cleared.reconcile({ snapshot: undefined, authority: host });
        cleared.advance(61_000);
        show(cleared, createSnapshot([alice]), ENDS_AT);
        expect(getResult(cleared, 'bob')).toMatchObject(nothing);
    });

    it('leaves the end of the match the last event of its frame', () => {
        const scene = new ArenaSceneState(initial, connectedClock);
        show(scene, createSnapshot([alice]), ENDS_AT);
        expect(scene.getSimulation().events.length).toBeGreaterThan(1);
        expect(scene.getSimulation().activeEvent?.kind).toBe('match-ended');
    });

    it('is kept by the page that becomes the host after the player left', () => {
        const scene = new ArenaSceneState(initial, connectedClock);
        show(scene, createSnapshot([alice, bob]), 55_000, guest);
        show(scene, createSnapshot([alice]), 56_000, guest);
        scene.advance(ENDS_AT);
        expect(scene.getSimulation().match?.status).toBe('active');
        show(scene, createSnapshot([alice]), ENDS_AT + 3_000, { ...host, epoch: 2 });
        expect(getResult(scene, 'bob')).toMatchObject(bobsResult);
    });

    it('is kept for the host who left, by the page that takes over', () => {
        const scene = new ArenaSceneState(initial, connectedClock);
        show(scene, createSnapshot([alice, bob]), 58_000, { ...guest, sessionId: 'bob' });
        show(scene, createSnapshot([bob]), 59_000, { ...guest, sessionId: 'bob' });
        show(scene, createSnapshot([bob]), ENDS_AT, { ...host, sessionId: 'bob', epoch: 2 });
        expect(scene.getSimulation().match?.results).toMatchObject([bobsResult, { sessionId: 'alice', scoreDelta: 10 }]);
    });

    it('is their present score, once, when they are back before the end', () => {
        const scene = new ArenaSceneState(initial, connectedClock);
        show(scene, createSnapshot([alice, bob]), 50_000);
        show(scene, createSnapshot([alice]), 51_000);
        show(scene, createSnapshot([alice, createPlayer('bob', { score: 231, kills: 4, deaths: 2 })]), 59_000);
        scene.advance(ENDS_AT);
        expect(scene.getSimulation().match?.results).toMatchObject([
            { sessionId: 'bob', scoreDelta: 231, killsDelta: 4 },
            { sessionId: 'alice', scoreDelta: 10 }
        ]);
    });

    it('is the one they left with last when they leave twice', () => {
        const scene = new ArenaSceneState(initial, connectedClock);
        show(scene, createSnapshot([alice, bob]), 50_000);
        show(scene, createSnapshot([alice]), 51_000);
        show(scene, createSnapshot([alice, createPlayer('bob', { score: 231 })]), 58_000);
        show(scene, createSnapshot([alice]), 59_000);
        scene.advance(ENDS_AT);
        expect(getResult(scene, 'bob')).toMatchObject({ scoreDelta: 231 });
    });

    it('counts from zero for a player who joined an open match after its start', () => {
        const scene = new ArenaSceneState(initial, connectedClock);
        const match = { ...createMatch(), baseline: {} };
        show(scene, createSnapshot([alice, bob], match), 58_000);
        show(scene, createSnapshot([alice], match), 59_000);
        scene.advance(ENDS_AT);
        expect(getResult(scene, 'bob')).toMatchObject(bobsResult);
    });

    it('is zero while the match still awaits their start values', () => {
        const scene = new ArenaSceneState(initial, connectedClock);
        const { baseline, ...match } = createMatch();
        const awaited = { ...match, baseline: { ...baseline, bob: { ...baseline.bob, startValues: 'awaiting-page' as const } } };
        show(scene, createSnapshot([alice, bob], awaited), 58_000);
        show(scene, createSnapshot([alice], awaited), 59_000);
        scene.advance(ENDS_AT);
        expect(scene.getSimulation().match?.results?.filter((entry) => entry.sessionId === 'bob')).toMatchObject([{ scoreDelta: 0 }]);
    });

    it('stays out of the next match, and the player out of the arena', () => {
        const scene = new ArenaSceneState(initial, connectedClock);
        show(scene, createSnapshot([alice, bob]), 58_000);
        show(scene, createSnapshot([alice]), 59_000);
        scene.advance(ENDS_AT);
        expect(scene.getSimulation().players.map((player) => player.sessionId)).toEqual(['alice']);
        const next = { ...createMatch(), matchId: 'next', startedAtEpochMs: 63_000, endsAtEpochMs: 123_000, baseline: {} };
        show(scene, createSnapshot([alice], next), 63_000);
        scene.advance(123_000);
        expect(scene.getSimulation().match?.results?.map((entry) => entry.sessionId)).toEqual(['alice']);
    });

    it('is the same on every page, as the others take the standings of the host', () => {
        const pages = [new ArenaSceneState(initial, connectedClock), new ArenaSceneState(initial, connectedClock)] as const;
        for (const [page, authority] of [[pages[0], host], [pages[1], guest]] as const) {
            show(page, createSnapshot([alice, bob]), 58_000, authority);
            show(page, createSnapshot([alice]), 59_000, authority);
            page.advance(ENDS_AT);
        }
        const published = toArenaSnapshot(pages[0].getSimulation(), 'arena', ENDS_AT);
        expect(published.match?.results).toHaveLength(2);
        show(pages[1], published, ENDS_AT + 100, guest);
        expect(pages[1].getSimulation().match?.results).toEqual(published.match?.results);
    });
});

/** One drawn frame: the scene takes the room's arena with a new pose of each player, then moves its own on. */
function show(scene: ArenaSceneState, snapshot: ArenaSnapshot, nowEpochMs: number, authority = host): void {
    const players = snapshot.players.map((player) => ({ ...player, updatedAtEpochMs: nowEpochMs }));
    scene.reconcile({ snapshot: { ...snapshot, players }, authority });
    scene.advance(nowEpochMs);
}

function getResult(scene: ArenaSceneState, sessionId: string) {
    return scene.getSimulation().match?.results?.find((entry) => entry.sessionId === sessionId);
}

function createSnapshot(players: readonly PlayerArenaState[], match: ArenaMatchState = createMatch()): ArenaSnapshot {
    return { ...toArenaSnapshot(initial, 'arena', STARTED_AT), players, match };
}

function createMatch(): ArenaMatchState {
    const start = { score: 0, kills: 0, deaths: 0 };
    return {
        matchId: 'match',
        status: 'active',
        enrollment: 'open',
        durationMs: 60_000,
        directorSessionId: 'alice',
        startedAtEpochMs: STARTED_AT,
        endsAtEpochMs: ENDS_AT,
        baseline: {
            alice: { sessionId: 'alice', username: 'alice', joinedOrder: 0, ...start },
            bob: { sessionId: 'bob', username: 'bob', joinedOrder: 1, ...start }
        }
    };
}

function createPlayer(sessionId: string, totals: Readonly<{ score: number; kills?: number; deaths?: number; }>): PlayerArenaState {
    return {
        sessionId,
        username: sessionId,
        color: '#ffffff',
        score: totals.score,
        position: [0, 1.72, 0],
        rotation: [0, 0, 0],
        vitals: { health: 100, maxHealth: 100, kills: totals.kills ?? 0, deaths: totals.deaths ?? 0 },
        loadout: { weaponKind: 'pulse-rifle', tier: 1 },
        seq: 1,
        updatedAtEpochMs: STARTED_AT
    };
}
