import type { ArenaSimulationState } from '@ar-eye-hunter/arena-contracts.ts';
import { finishArenaMatchIfDue, resolveNewestArenaAnswer, startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import { createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import { applyArenaRematchCommand, createArenaRematch } from '@ar-eye-hunter/arena-rematch.ts';
import { createInitialLoadoutState } from '@ar-eye-hunter/arena-weapons.ts';
import {
    createInitialArenaState,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import { describe, expect, it } from 'vitest';

const usernames: Readonly<Record<string, string>> = { alice: 'Alice', bob: 'Bob' };

function completedMatch() {
    let state = createInitialArenaState(12, 1_000);
    for (const sessionId of ['alice', 'bob']) {
        state = upsertPlayerPose(state, {
            sessionId,
            username: usernames[sessionId],
            color: '#ffffff',
            position: [0, 1.72, 0],
            rotation: [0, 0, 0],
            vitals: createInitialVitalsState(),
            loadout: createInitialLoadoutState(),
            score: 20,
            seq: 1,
            sentAtEpochMs: 1_000
        }, 1_000);
    }
    const started = startArenaMatch(state, { matchId: 'first', directorSessionId: 'alice', durationMs: 60_000, sentAtEpochMs: 1_000 }, 1_000);
    return finishArenaMatchIfDue(started.state, 61_001);
}
const authority = {
    nowEpochMs: 62_000,
    leaderSessionId: 'alice',
    participants: ['alice', 'bob', 'visitor'].map((sessionId) => ({ sessionId, participationKey: `${sessionId}-member` }))
};
const identity = { completedGameId: 'first', settingsKey: 'duration:60000:0' };
const aliceReady = { ...identity, kind: 'ready' as const, sessionId: 'alice', ready: true, participationKey: 'alice-member' };
const bobReady = { ...aliceReady, sessionId: 'bob', participationKey: 'bob-member' };
const start = { ...identity, kind: 'start' as const, sessionId: 'alice' };
const bobTotals = { score: 1_400, kills: 4, deaths: 3 };
const bobPose = {
    sessionId: 'bob',
    username: 'Bob',
    color: '#ffffff',
    position: [0, 1.72, 0] as const,
    rotation: [0, 0, 0] as const,
    seq: 1,
    sentAtEpochMs: 63_000
};

function confirmedMatch() {
    const alice = applyArenaRematchCommand(completedMatch(), aliceReady, authority).right!;
    return applyArenaRematchCommand(alice.state, bobReady, authority).right!.state;
}

describe('AR Eye play again together', () => {
    it('preserves results during preparation, requires both players and explicit director start', () => {
        const completed = completedMatch();
        expect(createArenaRematch(completed.match!).right?.preparation.players.every((player) => !player.ready)).toBe(true);
        const alice = applyArenaRematchCommand(completed, aliceReady, authority).right!;
        expect(alice.state.match?.results).toEqual(completed.match?.results);
        expect(applyArenaRematchCommand(alice.state, start, authority).left?.code).toBe('players-not-ready');
        const prepared = confirmedMatch();
        expect(prepared.match?.status).toBe('complete');
        expect(applyArenaRematchCommand(prepared, { ...start, sessionId: 'bob' }, authority).left?.code).toBe('leader-required');
        const next = applyArenaRematchCommand(prepared, start, authority).right!;
        expect(next.state.match?.status).toBe('active');
        expect(next.state.match?.matchId).not.toBe('first');
        expect(Object.keys(next.state.match!.baseline)).toEqual(['alice', 'bob']);
        expect(next.state.match?.rematch).toBeUndefined();
        expect(applyArenaRematchCommand(next.state, start, authority).left?.code).toBe('stale-preparation');
    });

    it('keeps first-match open enrollment when player poses arrive after a paused renderer starts it', () => {
        const empty = createInitialArenaState(12, 1_000);
        const started = startArenaMatch(empty, { matchId: 'first', directorSessionId: 'alice', durationMs: 60_000, sentAtEpochMs: 1_000 }, 1_000);
        const completed = finishArenaMatchIfDue({ ...started.state, players: completedMatch().players }, 61_001);
        expect(completed.match?.results?.map((entry) => entry.sessionId)).toEqual(['alice', 'bob']);
        expect(createArenaRematch(completed.match!).right?.preparation.players.map((entry) => entry.sessionId)).toEqual(['alice', 'bob']);
    });

    it('cancels readiness, invalidates settings changes, and restores preparation on a new director', () => {
        const prepared = confirmedMatch();
        const cancelled = applyArenaRematchCommand(prepared, { ...bobReady, ready: false }, authority).right!.state;
        expect(applyArenaRematchCommand(cancelled, start, authority).left?.code).toBe('players-not-ready');
        const changed = applyArenaRematchCommand(prepared, { ...start, kind: 'settings', durationMs: 180_000 }, authority).right!.state;
        expect(changed.match?.rematch?.preparation.players.every((player) => !player.ready)).toBe(true);
        expect(applyArenaRematchCommand(changed, aliceReady, authority).left?.code).toBe('stale-preparation');
        const next = applyArenaRematchCommand(prepared, { ...start, sessionId: 'bob' }, { ...authority, leaderSessionId: 'bob' }).right!;
        expect(next.state.match?.directorSessionId).toBe('bob');
    });

    it('excludes departed players and refuses watchers or stale membership consent', () => {
        const prepared = confirmedMatch();
        const solo = applyArenaRematchCommand(prepared, start, {
            ...authority,
            participants: authority.participants.filter((entry) => entry.sessionId !== 'bob')
        }).right!;
        expect(Object.keys(solo.state.match!.baseline)).toEqual(['alice']);
        const ended = finishArenaMatchIfDue(solo.state, 123_000);
        expect(ended.match?.results?.map((player) => player.sessionId)).toEqual(['alice']);
        expect(applyArenaRematchCommand(prepared, { ...bobReady, sessionId: 'watcher' }, authority).left?.code).toBe('player-required');
        expect(applyArenaRematchCommand(prepared, { ...bobReady, participationKey: 'obsolete' }, authority).left?.code).toBe('stale-participation');
    });

    it.each([
        { path: 'reloaded page, which counts from zero', atStart: { score: 0, kills: 0, deaths: 0 } },
        { path: 'page that kept its totals, such as a hidden tab', atStart: { score: 1_400, kills: 4, deaths: 3 } }
    ])('credits a player who was away at the start with all they earned since it, on a $path', ({ atStart }) => {
        const started = startWithout(['bob']);
        expect(started.match?.status).toBe('active');
        const totals = { score: atStart.score + 40, kills: atStart.kills + 2, deaths: atStart.deaths + 1 };
        const unaware = withPose(started, { sessionId: 'bob', seq: 1, ...totals });
        const played = withPose(unaware, { sessionId: 'bob', seq: 2, ...totals, atStart });
        expect(finishArenaMatchIfDue(played, 122_000).match?.results).toEqual([
            { sessionId: 'bob', username: 'Bob', scoreDelta: 40, killsDelta: 2, deathsDelta: 1, rank: 1 },
            { sessionId: 'alice', username: 'Alice', scoreDelta: 0, killsDelta: 0, deathsDelta: 0, rank: 2 }
        ]);
    });

    it.each([
        { page: 'states no totals', atStart: undefined },
        { page: 'scores nothing after the start', atStart: { score: 1_400, kills: 4, deaths: 3 } }
    ])('credits nothing to a page that kept its totals and $page', ({ atStart }) => {
        const returned = withPose(startWithout(['bob']), { sessionId: 'bob', seq: 1, ...bobTotals, atStart });
        expect(finishArenaMatchIfDue(returned, 122_000).match?.results?.map((entry) => entry.scoreDelta)).toEqual([0, 0]);
    });

    it.each([
        { totals: 'the last ones from before the start', agesMs: [4_000, 1_500, 500], scoreDelta: 30 },
        { totals: 'those from exactly the start', agesMs: [4_000, 1_000, 500], scoreDelta: 30 },
        { totals: 'the oldest, when the page remembers none from before the start', agesMs: [900, 600, 300], scoreDelta: 40 }
    ])('measures an absent player from $totals', ({ agesMs, scoreDelta }) => {
        const started = startWithout(['bob']);
        const recentTotals = [0, 10, 40].map((score, index) => ({ agoMs: agesMs[index], score, kills: 0, deaths: 0 }));
        const pose = { ...bobPose, score: 40, recentTotals };
        const returned = upsertPlayerPose(started, pose, started.match!.startedAtEpochMs + 1_000);
        expect(finishArenaMatchIfDue(returned, 122_000).match?.results?.[0]).toMatchObject({ sessionId: 'bob', scoreDelta });
    });

    it('keeps the start values of a player who was in the arena when their page states others', () => {
        const stated = withPose(startWithout([]), { sessionId: 'bob', seq: 2, score: 60, kills: 0, deaths: 0, atStart: { score: 0, kills: 0, deaths: 0 } });
        expect(finishArenaMatchIfDue(stated, 122_000).match?.results?.[0]).toMatchObject({ sessionId: 'bob', scoreDelta: 40 });
    });

    it('takes the start values of each of two absent players from their own page', () => {
        const alice = withPose(startWithout(['alice', 'bob']), {
            sessionId: 'alice',
            seq: 1,
            score: 300,
            kills: 1,
            deaths: 0,
            atStart: { score: 300, kills: 1, deaths: 0 }
        });
        const both = withPose(alice, { sessionId: 'bob', seq: 1, ...bobTotals, atStart: bobTotals });
        const played = withPose(both, { sessionId: 'alice', seq: 2, score: 310, kills: 1, deaths: 0 });
        expect(finishArenaMatchIfDue(played, 122_000).match?.results).toMatchObject([
            { sessionId: 'alice', scoreDelta: 10, killsDelta: 0 },
            { sessionId: 'bob', scoreDelta: 0, killsDelta: 0, deathsDelta: 0 }
        ]);
    });

    it('makes the arena that holds the start values the newest one, so a new director keeps them', () => {
        const started = startWithout(['bob']);
        const returned = withPose(started, { sessionId: 'bob', seq: 1, ...bobTotals, atStart: bobTotals });
        const answer = toArenaSnapshot(returned, 'room', 63_000);
        const held = toArenaSnapshot(started, 'room', 63_000);
        expect(resolveNewestArenaAnswer(held, new Map([['carol', answer]]))).toBe('carol');
        const later = withPose(returned, { sessionId: 'bob', seq: 2, ...bobTotals, score: 1_440, atStart: { ...bobTotals, score: 1_420 } });
        expect(later.revision).toBe(returned.revision);
        expect(finishArenaMatchIfDue(later, 122_000).match?.results?.[0]).toMatchObject({ sessionId: 'bob', scoreDelta: 40 });
    });

    it('credits nothing to a player whose start values are still awaited when the arena holds them again', () => {
        const held = { ...startWithout(['bob']), players: confirmedMatch().players };
        expect(finishArenaMatchIfDue(held, 122_000).match?.results).toMatchObject([
            { sessionId: 'alice', scoreDelta: 0 },
            { sessionId: 'bob', scoreDelta: 0 }
        ]);
    });

    it('ranks an absent player after the players present at the start on a tie, before and after their start values', () => {
        const started = startWithout(['alice']);
        const totals = { score: 300, kills: 1, deaths: 0 };
        const returned = withPose(started, { sessionId: 'alice', seq: 1, ...totals, atStart: totals });
        for (const state of [started, returned]) {
            expect(finishArenaMatchIfDue(state, 122_000).match?.results?.map((entry) => entry.sessionId)).toEqual(['bob', 'alice']);
        }
    });

    it('leaves a completed match as it is when the awaited player returns after it', () => {
        const completed = finishArenaMatchIfDue(startWithout(['bob']), 122_000);
        const returned = withPose(completed, { sessionId: 'bob', seq: 1, ...bobTotals, atStart: bobTotals });
        expect(returned.match).toBe(completed.match);
        expect(returned.revision).toBe(completed.revision);
    });

    it('keeps a player who never returns in the standings by name, and in the next preparation', () => {
        const completed = finishArenaMatchIfDue(startWithout(['bob']), 122_000);
        expect(completed.match?.results).toEqual([
            { sessionId: 'alice', username: 'Alice', scoreDelta: 0, killsDelta: 0, deathsDelta: 0, rank: 1 },
            { sessionId: 'bob', username: 'Bob', scoreDelta: 0, killsDelta: 0, deathsDelta: 0, rank: 2 }
        ]);
        expect(createArenaRematch(completed.match!).right?.preparation.players.map((entry) => entry.sessionId)).toEqual(['alice', 'bob']);
    });

    it('measures the match after next from its own start when the absent player returns between them', () => {
        const completed = finishArenaMatchIfDue(startWithout(['bob']), 122_000);
        const returned = withPose(completed, { sessionId: 'bob', seq: 1, score: 1_400, kills: 4, deaths: 3 });
        const next = startNext(returned);
        const played = withPose(next, { sessionId: 'bob', seq: 2, score: 1_420, kills: 5, deaths: 3 });
        expect(finishArenaMatchIfDue(played, 190_000).match?.results).toMatchObject([
            { sessionId: 'bob', scoreDelta: 20, killsDelta: 1, deathsDelta: 0 },
            { sessionId: 'alice', scoreDelta: 0 }
        ]);
    });
});

interface PoseTotals {
    readonly sessionId: string;
    readonly seq: number;
    readonly score: number;
    readonly kills: number;
    readonly deaths: number;
    /** What the player's page states their totals were when the match started. */
    readonly atStart?: Readonly<{ score: number; kills: number; deaths: number; }>;
}

function withPose(state: ArenaSimulationState, totals: PoseTotals): ArenaSimulationState {
    return upsertPlayerPose(state, {
        sessionId: totals.sessionId,
        username: usernames[totals.sessionId],
        color: '#ffffff',
        position: [0, 1.72, 0],
        rotation: [0, 0, 0],
        vitals: { ...createInitialVitalsState(), kills: totals.kills, deaths: totals.deaths },
        loadout: createInitialLoadoutState(),
        score: totals.score,
        recentTotals: totals.atStart && [{ agoMs: 63_000 - state.match!.startedAtEpochMs, ...totals.atStart }],
        seq: totals.seq,
        sentAtEpochMs: 63_000
    }, 63_000);
}

/** The next match starts while the room shows `absent` present and ready, and the arena does not hold them. */
function startWithout(absent: readonly string[]): ArenaSimulationState {
    const prepared = confirmedMatch();
    const arena = { ...prepared, players: prepared.players.filter((player) => !absent.includes(player.sessionId)) };
    return applyArenaRematchCommand(arena, start, authority).right!.state;
}

function startNext(completed: ArenaSimulationState): ArenaSimulationState {
    const next = { completedGameId: completed.match!.matchId };
    const later = { ...authority, nowEpochMs: 123_000 };
    const alice = applyArenaRematchCommand(completed, { ...aliceReady, ...next }, later).right!.state;
    const bob = applyArenaRematchCommand(alice, { ...bobReady, ...next }, later).right!.state;
    return applyArenaRematchCommand(bob, { ...start, ...next }, later).right!.state;
}
