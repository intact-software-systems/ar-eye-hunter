import { describe, expect, it } from 'vitest';

import type { ArenaSnapshot } from '../../../packages/ar-eye-hunter/arena-contracts.ts';
import {
    finishArenaMatchIfDue,
    isArenaSnapshotAhead,
    isArenaSnapshotBehindCompletedMatch,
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
describe('a player\'s arena that a new director compares with its own', () => {
    const held = toSnapshot(createCompletedState());
    const fresh = toArenaSnapshot(createInitialArenaState(undefined, NOW_MS), 'arena-1', NOW_MS);

    it('is ahead when it holds a match and the director holds none, or no arena at all', () => {
        expect(isArenaSnapshotAhead(held, fresh)).toBe(true);
        expect(isArenaSnapshotAhead(held, undefined)).toBe(true);
    });

    it('is ahead only at a newer revision of the same match', () => {
        expect(isArenaSnapshotAhead({ ...held, revision: held.revision + 1 }, held)).toBe(true);
        expect(isArenaSnapshotAhead(held, held)).toBe(false);
        expect(isArenaSnapshotAhead(held, { ...held, revision: held.revision + 1 })).toBe(false);
    });

    it('is never ahead without a match, or with another match', () => {
        expect(isArenaSnapshotAhead(fresh, undefined)).toBe(false);
        const other = { ...held, revision: held.revision + 5, match: { ...held.match!, matchId: 'another-match' } };
        expect(isArenaSnapshotAhead(other, held)).toBe(false);
    });
});
