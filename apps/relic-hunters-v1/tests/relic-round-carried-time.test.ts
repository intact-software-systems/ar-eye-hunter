// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    applyRelicCommand,
    createRelicGame,
    RELIC_PROTOCOL_VERSION,
    toPublicRelicSnapshot,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';

import { requireRelicCommandApplied } from '../../../packages/tests/relic-hunters/require-relic-command-applied.ts';
import type { RelicHuntersRuntime } from '../src/game/relic-hunters-runtime.ts';
import { useRelicHunters } from '../src/game/use-relic-hunters.ts';
import type { RelicPreferences } from '../src/game/use-relic-preferences.ts';
import { useRelicTurn, type RelicTurn } from '../src/game/use-relic-turn.ts';
import { RelicRuntimeBackend } from './relic-runtime-backend.ts';

const ROUND_STARTED_AT_EPOCH_MS = 1_800_000_000_000;
const ROUND_TIME_LIMIT_MS = 60_000;
/** The page's window of server time is this wide and the server is at its early edge, where an early submit shows. */
const WINDOW_WIDTH_MS = 560;

const { page: servedPage } = vi.hoisted(() => ({
    page: { backend: undefined as RelicHuntersRuntime.Dependencies | undefined }
}));
vi.mock('../src/game/relic-hunters-browser.ts', () => ({ browserRelicRuntimeDeps: () => servedPage.backend }));

describe('A planned round after the page lost the server time', () => {
    beforeEach(() => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: ROUND_STARTED_AT_EPOCH_MS });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it.each([
        ['an unchanged device clock', 0],
        ['a device clock set 61 s ahead', 61_000],
        ['a device clock set 61 s back', -61_000]
    ])('sends the chosen plan once, when the round is certainly over, with %s', async (_case, wallClockChangeMs) => {
        const page = await openPlanningPage();
        await page.pass(10_000);
        const chosen = await page.chooseMove();
        page.loseServerTime();
        vi.setSystemTime(Date.now() + wallClockChangeMs);

        await page.pass(20_000);
        expect(page.turn().timeRemainingMs).toBeGreaterThan(29_000);
        expect(page.turn().timeRemainingMs).toBeLessThanOrEqual(30_000);
        await page.pass(30_000);
        expect(page.turn().isRoundOver).toBe(false);
        expect(page.sentPlans()).toEqual([]);

        await page.pass(250);
        expect(page.turn().isRoundOver).toBe(true);
        expect(page.sentPlans()).toEqual([{ round: 1, action: chosen }]);
        await page.pass(10_000);
        expect(page.sentPlans()).toEqual([{ round: 1, action: chosen }]);
    });

    it('counts and sends nothing when the page never knew the server time in the round', async () => {
        const page = await openPlanningPage({ knowsServerTime: false });
        await page.chooseMove();
        await page.pass(120_000);
        expect(page.turn().timeRemainingMs).toBeNull();
        expect(page.turn().isRoundOver).toBe(false);
        expect(page.sentPlans()).toEqual([]);
    });

    it('sends late, never early, when the device slept', async () => {
        const page = await openPlanningPage();
        const chosen = await page.chooseMove();
        await page.pass(10_000);
        page.loseServerTime();
        page.sleep(30_000);

        await page.pass(49_000);
        expect(page.sentPlans()).toEqual([]);
        await page.pass(2_000);
        expect(page.sentPlans()).toEqual([{ round: 1, action: chosen }]);
    });

    it('prefers the server time once the page knows it again', async () => {
        const page = await openPlanningPage();
        const chosen = await page.chooseMove();
        await page.pass(10_000);
        page.loseServerTime();
        page.sleep(55_000);
        await page.pass(1_000);
        expect(page.sentPlans()).toEqual([]);

        page.learnServerTime();
        await page.pass(250);
        expect(page.sentPlans()).toEqual([{ round: 1, action: chosen }]);
    });

    it('names the planned round when the server is already in a later one, and sends the plan once', async () => {
        const page = await openPlanningPage();
        const chosen = await page.chooseMove();
        await page.pass(10_000);
        page.loseServerTime();
        page.serveSilently({ ...page.round, round: 2, roundStartedAtEpochMs: page.serverEpochMs() + 40_000 });

        await page.pass(172_000);
        expect(page.sentPlans()).toEqual([{ round: 1, action: chosen }]);
    });

    it('sends the plan while the game cannot be read', async () => {
        const page = await openPlanningPage();
        const chosen = await page.chooseMove();
        page.failReads();

        await page.pass(62_000);
        expect(page.sentPlans()).toEqual([{ round: 1, action: chosen }]);
    });

    it.each([
        ['a later round', { round: 2 }],
        ['a new game', { createdAtEpochMs: ROUND_STARTED_AT_EPOCH_MS + 11_000 }]
    ])('does not carry the remaining time into %s', async (_case, next) => {
        const page = await openPlanningPage();
        await page.chooseMove();
        await page.pass(10_000);
        page.loseServerTime();
        await page.pass(1_000);
        expect(page.turn().timeRemainingMs).not.toBeNull();

        await page.deliver({ ...page.round, ...next, roundStartedAtEpochMs: page.serverEpochMs() });
        await page.pass(120_000);
        expect(page.turn().timeRemainingMs).toBeNull();
        expect(page.sentPlans()).toEqual([]);
    });
});

/** Alice's page in the first planned round, with the server's time, the device's elapsed time and its wall clock apart. */
async function openPlanningPage({ knowsServerTime } = { knowsServerTime: true }) {
    let serverEpochMs = ROUND_STARTED_AT_EPOCH_MS;
    let monotonicMs = 5_000;
    let known = knowsServerTime;
    const backend = Object.assign(new RelicRuntimeBackend(), {
        serverClock: {
            deadlineAfter: (durationMs: number) => known ? serverEpochMs + WINDOW_WIDTH_MS + durationMs : undefined,
            compareDeadline: (deadlineEpochMs: number) =>
                !known
                    ? 'unavailable' as const
                    : serverEpochMs + WINDOW_WIDTH_MS < deadlineEpochMs
                    ? 'before' as const
                    : serverEpochMs >= deadlineEpochMs
                    ? 'at-or-after' as const
                    : 'overlaps' as const
        },
        nowMonotonicMs: () => monotonicMs
    });
    servedPage.backend = backend;
    let current: RelicTurn | undefined;
    function Page() {
        current = useRelicTurn(useRelicHunters(), PREFERENCES, []);
        return null;
    }
    const root = createRoot(document.createElement('div'));
    onTestFinished(async () => {
        await act(async () => root.unmount());
        await backend.recentRooms.whenIdle();
    });
    await act(async () => root.render(createElement(Page)));
    const round = createPlanningSnapshot();
    const deliver = (snapshot: RelicPublicSnapshot) => act(async () => backend.deliverSnapshot(snapshot));
    await deliver(round);
    const turn = (): RelicTurn => {
        if (!current) {
            throw new Error('Expected the page to have rendered a turn');
        }
        return current;
    };
    return {
        round,
        deliver,
        turn,
        serverEpochMs: () => serverEpochMs,
        chooseMove: async () => {
            const targetRoomId = turn().viewModel.moveTargets.at(-1);
            if (!targetRoomId) {
                throw new Error('Expected a room to move to');
            }
            await act(async () => turn().actions.selectMove(targetRoomId));
            return { kind: 'move', targetRoomId };
        },
        pass: async (durationMs: number) => {
            for (let passedMs = 0; passedMs < durationMs; passedMs += 250) {
                serverEpochMs += 250;
                monotonicMs += 250;
                await act(async () => vi.advanceTimersByTime(250));
            }
        },
        /** The server's time goes on while the device's elapsed time and its timers stand still. */
        sleep: (durationMs: number) => {
            serverEpochMs += durationMs;
        },
        loseServerTime: () => {
            known = false;
        },
        learnServerTime: () => {
            known = true;
        },
        /** The server holds this game, and the page has not been told. */
        serveSilently: (snapshot: RelicPublicSnapshot) => {
            backend.fetchSnapshot = async () => snapshot;
        },
        failReads: () => {
            backend.fetchSnapshot = async () => {
                throw new Error('Game unavailable');
            };
        },
        sentPlans: () => backend.commands.flatMap(({ command }) => command.kind === 'submit-action' ? [{ round: command.round, action: command.action }] : [])
    };
}

const PREFERENCES: RelicPreferences = {
    lang: 'en',
    ambientEnabled: false,
    helpVisible: false,
    toggleLanguage: () => undefined,
    toggleAmbient: () => undefined,
    enableAmbient: () => undefined,
    setHelpVisible: () => undefined
};

function createPlanningSnapshot(): RelicPublicSnapshot {
    const commands = [
        ['alice-session', 'join-expedition'],
        ['bob-session', 'join-expedition'],
        ['alice-session', 'start-expedition']
    ] as const;
    const planning = commands.reduce((state, [senderId, kind]) =>
        requireRelicCommandApplied(applyRelicCommand(state, {
            protocolVersion: RELIC_PROTOCOL_VERSION,
            gameId: 'room-1',
            username: senderId,
            kind
        }, {
            senderId,
            now: ROUND_STARTED_AT_EPOCH_MS,
            presentPlayerIds: ['alice-session', 'bob-session']
        })).state, createRelicGame('room-1', 'room-1', ROUND_STARTED_AT_EPOCH_MS));
    const snapshot = toPublicRelicSnapshot(planning);
    expect(snapshot.roundTimeLimitMs).toBe(ROUND_TIME_LIMIT_MS);
    return snapshot;
}
