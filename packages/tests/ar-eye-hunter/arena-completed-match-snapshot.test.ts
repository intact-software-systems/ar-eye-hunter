import { describe, expect, it } from 'vitest';

import type { ArenaSnapshot } from '../../../packages/ar-eye-hunter/arena-contracts.ts';
import {
    finishArenaMatchIfDue,
    isArenaSnapshotAhead,
    isArenaSnapshotBehindCompletedMatch,
    resolveNewestArenaSnapshot,
    startArenaMatch
} from '../../../packages/ar-eye-hunter/arena-match.ts';
import { createInitialVitalsState } from '../../../packages/ar-eye-hunter/arena-player-state.ts';
import { applyArenaRematchCommand } from '../../../packages/ar-eye-hunter/arena-rematch.ts';
import { createInitialLoadoutState } from '../../../packages/ar-eye-hunter/arena-weapons.ts';
import {
    createInitialArenaState,
    toArenaSnapshot,
    upsertPlayerPose
} from '../../../packages/ar-eye-hunter/simulation.ts';

const NOW_MS = 1_000_000;
const PLAYERS = ['director', 'peer'] as const;

/** A match both players completed, as the director that ran it holds it. */
function createCompletedState() {
    let state = createInitialArenaState(12, NOW_MS - 70_000);
    for (const sessionId of PLAYERS) {
        state = upsertPlayerPose(state, {
            sessionId,
            username: sessionId,
            color: '#ffffff',
            position: [0, 1.72, 0],
            rotation: [0, 0, 0],
            vitals: createInitialVitalsState(),
            loadout: createInitialLoadoutState(),
            score: 20,
            seq: 1,
            sentAtEpochMs: NOW_MS - 70_000
        }, NOW_MS - 70_000);
    }
    const started = startArenaMatch(state, {
        matchId: 'completed-match',
        directorSessionId: 'director',
        durationMs: 60_000,
        sentAtEpochMs: NOW_MS - 61_000
    }, NOW_MS - 61_000);
    return finishArenaMatchIfDue(started.state, NOW_MS);
}

function toSnapshot(state: ReturnType<typeof createCompletedState>): ArenaSnapshot {
    return toArenaSnapshot(state, 'arena-1', NOW_MS);
}

describe('a director snapshot reaching a page that holds a completed match', () => {
    const completed = createCompletedState();
    const held = toSnapshot(completed);

    // A director page that reloaded without the room's state starts a new arena (`ArenaSceneRuntime`).
    it('is behind the match when it lacks a match, as a reloaded director\'s new arena does', () => {
        const fresh = toArenaSnapshot(createInitialArenaState(undefined, NOW_MS), 'arena-1', NOW_MS);
        expect(isArenaSnapshotBehindCompletedMatch(held, fresh)).toBe(true);
    });

    it('is behind the match when it is an older revision of the same match', () => {
        const older = { ...held, revision: held.revision - 1 };
        expect(isArenaSnapshotBehindCompletedMatch(held, older)).toBe(true);
    });

    it('is not behind the match when it is the same revision or a newer one of that match', () => {
        expect(isArenaSnapshotBehindCompletedMatch(held, held)).toBe(false);
        expect(isArenaSnapshotBehindCompletedMatch(held, { ...held, revision: held.revision + 1 })).toBe(false);
    });

    // A rematch starts a new match id, `match:<completed>:<revision>` (`startPreparedArenaMatch`).
    it('is not behind the match when the director started the rematch from it', () => {
        const preparation = applyArenaRematchCommand(completed, {
            kind: 'ready',
            ready: true,
            sessionId: 'director',
            participationKey: 'director-key',
            completedGameId: 'completed-match',
            settingsKey: 'duration:60000:0'
        }, {
            nowEpochMs: NOW_MS,
            leaderSessionId: 'director',
            participants: [{ sessionId: 'director', participationKey: 'director-key' }]
        });
        expect(preparation.left).toBeUndefined();
        const rematch = applyArenaRematchCommand(preparation.right!.state, {
            kind: 'start',
            sessionId: 'director',
            completedGameId: 'completed-match',
            settingsKey: 'duration:60000:0'
        }, {
            nowEpochMs: NOW_MS,
            leaderSessionId: 'director',
            participants: [{ sessionId: 'director', participationKey: 'director-key' }]
        });
        expect(rematch.left).toBeUndefined();
        const next = toSnapshot(rematch.right!.state);
        expect(next.match).toMatchObject({ status: 'active' });
        expect(next.match?.matchId).not.toBe('completed-match');
        expect(isArenaSnapshotBehindCompletedMatch(held, next)).toBe(false);
    });

    it('is never behind when the page holds no completed match', () => {
        const fresh = toArenaSnapshot(createInitialArenaState(undefined, NOW_MS), 'arena-1', NOW_MS);
        expect(isArenaSnapshotBehindCompletedMatch(undefined, fresh)).toBe(false);
        expect(isArenaSnapshotBehindCompletedMatch(fresh, { ...fresh, revision: 0 })).toBe(false);
    });
});

// A new director takes the newest arena its players answered when it is ahead of its own (`ArenaDirectorStateRecovery`).
// The arena's revision is one counter across its matches (`startArenaMatch`, `startPreparedArenaMatch`), and an arena
// that started a match never holds none again (`createInitialArenaState` is the only state without one).
describe('a player\'s arena that a new director compares with its own', () => {
    const completed = createCompletedState();
    const held = toSnapshot(completed);
    const fresh = toArenaSnapshot(createInitialArenaState(undefined, NOW_MS), 'arena-1', NOW_MS);
    const rematch = toSnapshot(startRematch(completed));

    it('is ahead when it holds a match and the director holds none, or no arena at all', () => {
        expect(isArenaSnapshotAhead(held, fresh)).toBe(true);
        expect(isArenaSnapshotAhead(held, undefined)).toBe(true);
    });

    it('is ahead at a higher revision of the room\'s arena, whichever match it holds', () => {
        expect(isArenaSnapshotAhead({ ...held, revision: held.revision + 1 }, held)).toBe(true);
        expect(rematch.match?.matchId).not.toBe(held.match?.matchId);
        expect(rematch.revision).toBeGreaterThan(held.revision);
        expect(isArenaSnapshotAhead(rematch, held)).toBe(true);
        expect(isArenaSnapshotAhead(held, rematch)).toBe(false);
        expect(isArenaSnapshotAhead(held, held)).toBe(false);
    });

    // Free play: the scores and pickups of an arena that has started no match.
    it('is ahead without a match at a higher revision of an arena that holds none either', () => {
        expect(isArenaSnapshotAhead(fresh, undefined)).toBe(true);
        expect(isArenaSnapshotAhead({ ...fresh, revision: fresh.revision + 3 }, fresh)).toBe(true);
        expect(isArenaSnapshotAhead(fresh, { ...fresh, revision: fresh.revision + 3 })).toBe(false);
    });

    it('is never ahead without a match of an arena that holds one', () => {
        expect(isArenaSnapshotAhead({ ...fresh, revision: held.revision + 5 }, held)).toBe(false);
    });
});

describe('the newest arena a new director takes from its players\' answers', () => {
    const completed = createCompletedState();
    const held = toSnapshot(completed);
    const rematch = toSnapshot(startRematch(completed));

    it('is the highest revision answered, in whichever order the answers came', () => {
        expect(resolveNewestArenaSnapshot(held, new Map([['a', held], ['b', rematch]]))).toBe(rematch);
        expect(resolveNewestArenaSnapshot(held, new Map([['b', rematch], ['a', held]]))).toBe(rematch);
        expect(resolveNewestArenaSnapshot(undefined, new Map([['b', rematch], ['a', held]]))).toBe(rematch);
    });

    it('is none when no answer is ahead of the director\'s own arena', () => {
        expect(resolveNewestArenaSnapshot(rematch, new Map([['a', held], ['b', rematch]]))).toBeUndefined();
        expect(resolveNewestArenaSnapshot(held, new Map())).toBeUndefined();
    });

    it('is the answer of the first session in order among answers at the same revision', () => {
        const other = { ...rematch, match: { ...rematch.match!, matchId: 'another-match' } };
        expect(resolveNewestArenaSnapshot(held, new Map([['b', other], ['a', rematch]]))).toBe(rematch);
        expect(resolveNewestArenaSnapshot(held, new Map([['a', rematch], ['b', other]]))).toBe(rematch);
    });
});

/** The rematch both players readied for, started from the completed match at the arena's next revision. */
function startRematch(completed: ReturnType<typeof createCompletedState>): ReturnType<typeof createCompletedState> {
    const authority = {
        nowEpochMs: NOW_MS,
        leaderSessionId: 'director',
        participants: [{ sessionId: 'director', participationKey: 'director-key' }]
    };
    const identity = { sessionId: 'director', completedGameId: 'completed-match', settingsKey: 'duration:60000:0' };
    const ready = applyArenaRematchCommand(completed, {
        ...identity,
        kind: 'ready',
        ready: true,
        participationKey: 'director-key'
    }, authority);
    const started = applyArenaRematchCommand(ready.right!.state, { ...identity, kind: 'start' }, authority);
    return started.right!.state;
}
