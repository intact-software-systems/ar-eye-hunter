import { describe, expect, it } from 'vitest';

import { createRelicGame, toPublicRelicSnapshot, type RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import { RallarGameDeadlineCountdown } from '@shared-web/game/match/rallar-game-deadline-countdown.ts';
import { compareTestDeadline } from '../../../packages/tests/shared-web/compare-test-deadline.ts';
import { createManualTimers } from '../../../packages/tests/shared/resilience/manual-timers.ts';
import { readRelicRoundClock } from '../src/game/runtime/read-relic-round-clock.ts';
import { RelicRoundDeadlineRepair } from '../src/game/runtime/relic-round-deadline-repair.ts';

const ROUND_STARTED_AT_EPOCH_MS = 1_800_000_000_000;
const ROUND_TIME_LIMIT_MS = 60_000;

describe('Relic round clock', () => {
    it('counts down and ends the round by server time', () => {
        const snapshot = createPlanningSnapshot();

        expect(readRelicRoundClock(snapshot, countdown(serverTime(20_000)))).toEqual({ remainingMs: 40_000, isOver: false });
        expect(readRelicRoundClock(snapshot, countdown(serverTime(60_000)))).toEqual({ remainingMs: 0, isOver: true });
    });

    it('does not end the round while the server time may still be before the deadline', () => {
        const clock = { ...serverTime(60_050), compareDeadline: () => 'overlaps' as const };

        expect(readRelicRoundClock(createPlanningSnapshot(), countdown(clock))).toEqual({ remainingMs: -50, isOver: false });
    });

    it('shows no countdown and never ends the round while the page holds no server time', () => {
        expect(readRelicRoundClock(createPlanningSnapshot(), countdown(NO_SERVER_TIME))).toEqual({ remainingMs: null, isOver: false });
    });

    it('has no countdown outside planning', () => {
        const lobby = { ...createPlanningSnapshot(), phase: 'lobby' as const };

        expect(readRelicRoundClock(lobby, countdown(serverTime(0)))).toEqual({ remainingMs: null, isOver: false });
        expect(readRelicRoundClock(undefined, countdown(serverTime(0)))).toEqual({ remainingMs: null, isOver: false });
    });
});

describe('Relic round deadline repair', () => {
    it.each([20_000, 61_000, -61_000])('first refreshes at the server deadline on a device %i ms from the server', async (skewMs) => {
        const repair = createRepair(skewMs, (passedMs) => 10_000 + passedMs);
        repair.owner.observe(createPlanningSnapshot());

        await repair.timers.advance(49_999);
        expect(repair.refreshes()).toBe(0);
        await repair.timers.advance(1);
        expect(repair.refreshes()).toBe(1);
        await repair.timers.advance(2_000);
        expect(repair.refreshes()).toBe(2);
        repair.owner.clear();
    });

    it('waits the whole round length while the page holds no server time', async () => {
        const repair = createRepair(61_000, () => undefined);
        repair.owner.observe(createPlanningSnapshot());

        await repair.timers.advance(ROUND_TIME_LIMIT_MS - 1);
        expect(repair.refreshes()).toBe(0);
        await repair.timers.advance(1);
        expect(repair.refreshes()).toBe(1);
        repair.owner.clear();
    });

    it('refreshes at once for a round that is over by the time carried on, when another plan arrives', async () => {
        const repair = createRepair(0, (passedMs) => passedMs === 0 ? 10_000 : undefined);
        const [alice] = createPlanningSnapshot().players;
        const snapshot = {
            ...createPlanningSnapshot(),
            players: ['alice', 'bob', 'carol'].map((playerId) => ({ ...alice!, playerId }))
        };
        repair.owner.observe(snapshot);
        await repair.timers.advance(61_000);
        const before = repair.refreshes();
        expect(before).toBeGreaterThan(0);

        repair.owner.observe({ ...snapshot, submittedPlayerIds: ['bob'] });
        await repair.timers.advance(1);
        expect(repair.refreshes()).toBe(before + 1);
        repair.owner.clear();
    });

    it('plans its wait again by server time once the page holds one', async () => {
        const repair = createRepair(61_000, (passedMs) => passedMs < 5_000 ? undefined : 25_000 + passedMs);
        repair.owner.observe(createPlanningSnapshot());
        await repair.timers.advance(5_000);

        await repair.timers.advance(29_999);
        expect(repair.refreshes()).toBe(0);
        expect(repair.timers.pendingCount()).toBe(1);
        await repair.timers.advance(1);
        expect(repair.refreshes()).toBe(1);
        repair.owner.clear();
        expect(repair.timers.pendingCount()).toBe(0);
    });
});

const NO_SERVER_TIME = { deadlineAfter: () => undefined, compareDeadline: () => 'unavailable' as const };

/** The server's time, exactly known, the given time after the round started. */
function serverTime(elapsedMs: number) {
    const serverEpochMs = ROUND_STARTED_AT_EPOCH_MS + elapsedMs;
    return {
        deadlineAfter: (durationMs: number) => serverEpochMs + durationMs,
        compareDeadline: compareTestDeadline(() => serverEpochMs)
    };
}

function countdown(serverClock: RallarGameDeadlineCountdown.Dependencies['serverClock']) {
    return new RallarGameDeadlineCountdown({ serverClock, nowMonotonicMs: () => 0 });
}

/** `elapsedMsOnServer` is how far into the round the server is, once this much device time passed; undefined if unknown. */
function createRepair(skewMs: number, elapsedMsOnServer: (passedMs: number) => number | undefined) {
    const startedAtMs = ROUND_STARTED_AT_EPOCH_MS + 10_000 + skewMs;
    const timers = createManualTimers(startedAtMs);
    const readServerClock = () => {
        const elapsedMs = elapsedMsOnServer(timers.nowMs() - startedAtMs);
        return elapsedMs === undefined ? NO_SERVER_TIME : serverTime(elapsedMs);
    };
    let refreshes = 0;
    const owner = new RelicRoundDeadlineRepair({
        timers,
        countdown: new RallarGameDeadlineCountdown({
            serverClock: {
                deadlineAfter: (durationMs) => readServerClock().deadlineAfter(durationMs),
                compareDeadline: (deadlineEpochMs) => readServerClock().compareDeadline(deadlineEpochMs)
            },
            nowMonotonicMs: timers.nowMs
        }),
        refresh: async () => {
            refreshes += 1;
        }
    }, { intervalMs: 2_000 });
    return { owner, timers, refreshes: () => refreshes };
}

function createPlanningSnapshot(): RelicPublicSnapshot {
    const lobby = toPublicRelicSnapshot(createRelicGame('room-1', 'room-1', ROUND_STARTED_AT_EPOCH_MS));
    return {
        ...lobby,
        phase: 'planning',
        roundStartedAtEpochMs: ROUND_STARTED_AT_EPOCH_MS,
        roundTimeLimitMs: ROUND_TIME_LIMIT_MS,
        submittedPlayerIds: [],
        players: [
            {
                playerId: 'alice-session',
                username: 'Alice',
                characterId: 'kael-ironstride',
                roomId: 'entrance',
                escaped: false,
                defeated: false
            } as RelicPublicSnapshot['players'][number]
        ]
    };
}
