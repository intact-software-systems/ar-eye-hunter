import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { EDGE_TRIAL_GLOBAL } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { SimulatedRoom, type RoomBenchInput } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/run-room-bench.ts';
import type { SimulatedPagePrograms } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-page.ts';
import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';
import { createTrialParticipant } from '../edge-trial-run-fixture.ts';

const ENTER_MS = 100;
const INPUT: RoomBenchInput = {
    arm: 'today-fallback',
    condition: 'good',
    seed: 1_000,
    pageCount: 3,
    durationMs: 20_000,
    drainMs: 5_000,
    pairStayMs: 9_000,
    churnEveryMs: 4_000,
    sendIntervalMs: 1_000,
    payloadBytes: 200,
    messagesAtOnce: 1,
    ackDelayMs: 50,
    confirmationTtlMs: 30_000,
    ackTimeoutMs: 2_000,
    maxResends: 3,
    repair: {
        todayReceipt: undefined,
        minWaitMs: 2_000,
        maxWaitMs: 2_000,
        refusedRetryMs: undefined,
        handOverAfterMs: undefined,
        lastTryAfterMs: undefined,
        joiningCountsHeld: false,
        asking: { slowConfirmationMs: 0, gapRandomMs: 0, joinMs: 0 }
    },
    narrowEndsAfterMs: undefined,
    gapWaitMs: 300,
    meshMinSize: 16,
    degreeLimit: 5,
    senders: 'every-page',
    closedLink: undefined,
    observesLinks: false,
    fullChannelRetryMs: undefined,
    channelLimitBytes: undefined,
    leavesAs: 'closed-context',
    rowsPath: undefined,
    peerTimes: { descriptionMs: 1, handshakeMs: 5, remoteCloseMs: 3 },
    tabCloseMs: 300,
    serverStatementMs: 0,
    bundleDirectory: ''
};

/** A room whose pages do nothing but enter; those named in `neverEntering` do not even that. */
async function runRoomOfIdlePages(neverEntering: readonly string[], changes: Partial<RoomBenchInput> = {}) {
    const clock = new VirtualClock(0);
    const hiddenPages: string[] = [];
    const lastTickAtMs = new Map<string, number>();
    const programs: SimulatedPagePrograms = {
        page: (...globals) => {
            const [page, window] = globals as [object, EventTarget];
            let name = '';
            window.addEventListener('pagehide', () => hiddenPages.push(name));
            (Reflect.get(page, 'setInterval') as typeof setInterval)(() => lastTickAtMs.set(name, clock.nowMs()), 10);
            Reflect.set(page, EDGE_TRIAL_GLOBAL, {
                enter: async (entered: { readonly pageName: string; }) => {
                    name = entered.pageName;
                    await new Promise<void>((resolve) => {
                        if (!neverEntering.includes(name)) {
                            clock.schedule(ENTER_MS, resolve);
                        }
                    });
                    return name;
                },
                readActiveSessionCount: () => INPUT.pageCount,
                startSending: () => undefined,
                stopSending: () => undefined,
                readRecord: () => createTrialParticipant(name)
            });
        },
        database: () => ({ IDBFactory, IDBKeyRange })
    };
    const server = { fetch: async () => new Response(), upgrade: async () => false };
    const { run } = await new SimulatedRoom({ ...INPUT, ...changes }, { clock, server, programs }).run();
    return { run, hiddenPages, lastTickAtMs };
}

describe('a simulated room', () => {
    it('measures each page while the room was sending, from its own joining or the start', async () => {
        const { run } = await runRoomOfIdlePages([]);

        const { startedAtMs, stoppedAtMs, participants } = run;
        expect(participants.map(({ name, leftAtMs }) => [name, leftAtMs !== undefined])).toContainEqual(['p4', false]);
        expect(participants.filter(({ leftAtMs }) => leftAtMs !== undefined)).toHaveLength(2);
        for (const { joinedAtMs, leftAtMs, measuredMs } of participants) {
            expect(measuredMs).toBe((leftAtMs ?? stoppedAtMs) - Math.max(joinedAtMs, startedAtMs));
        }
    });

    it('lets a leaving page run on until its tab is gone, and never tells it, as the browser runs close a context', async () => {
        const { run, hiddenPages, lastTickAtMs } = await runRoomOfIdlePages([]);

        const leavers = run.participants.filter(({ leftAtMs }) => leftAtMs !== undefined);
        expect(leavers).toHaveLength(2);
        for (const { name, leftAtMs } of leavers) {
            expect(lastTickAtMs.get(name)! - leftAtMs!).toBeGreaterThan(INPUT.tabCloseMs - 20);
            expect(lastTickAtMs.get(name)! - leftAtMs!).toBeLessThanOrEqual(INPUT.tabCloseMs);
        }
        expect(hiddenPages).toEqual([]);
    });

    it('keeps the pace of joins and leaves when a join takes longer than the time between them', async () => {
        const { run } = await runRoomOfIdlePages([], { churnEveryMs: ENTER_MS / 2, durationMs: 1_000 });

        const { startedAtMs, participants } = run;
        const leftAfterMs = participants.flatMap(({ leftAtMs }) => leftAtMs === undefined ? [] : leftAtMs - startedAtMs);
        expect(leftAfterMs).toHaveLength(10);
        expect(leftAfterMs.at(-1)).toBe(9 * ENTER_MS);
    });

    it('goes on without a player that does not get in, and names it', async () => {
        const { run } = await runRoomOfIdlePages(['p4']);

        expect(run.failedJoins).toEqual(['p4 did not enter before the run ended']);
        expect(run.participants.map(({ name }) => name)).not.toContain('p4');
    });
});
