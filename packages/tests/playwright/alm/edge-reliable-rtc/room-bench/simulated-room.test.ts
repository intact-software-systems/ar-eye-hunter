import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { EDGE_TRIAL_GLOBAL } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { SimulatedRoom, type RoomBenchInput } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/run-room-bench.ts';
import type { SimulatedPagePrograms } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-page.ts';
import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';
import { createTrialParticipant } from '../edge-trial-run-fixture.ts';

const ENTER_MS = 100;
const ENTER_TIMEOUT_MS = 60_000;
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
    ackDelayMs: 50,
    confirmationTtlMs: 30_000,
    ackTimeoutMs: 2_000,
    maxResends: 3,
    gapWaitMs: 300,
    meshMinSize: 16,
    degreeLimit: 5,
    senders: 'every-page',
    closedLink: undefined,
    observesLinks: false,
    peerTimes: { descriptionMs: 1, handshakeMs: 5, remoteCloseMs: 3 },
    tabCloseMs: 300,
    bundleDirectory: ''
};

/** A room whose pages do nothing but enter; those named in `neverEntering` do not even that. */
async function runRoomOfIdlePages(neverEntering: readonly string[]) {
    const clock = new VirtualClock(0);
    const closedPages: string[] = [];
    const programs: SimulatedPagePrograms = {
        page: (...globals) => {
            const [page, window] = globals as [object, EventTarget];
            let name = '';
            window.addEventListener('pagehide', () => closedPages.push(name));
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
    const { run } = await new SimulatedRoom(INPUT, { clock, server, programs }).run();
    return { run, closedPages };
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

    it('closes the page of a player that could not join in time, and goes on without it', async () => {
        const { run, closedPages } = await runRoomOfIdlePages(['p4']);

        expect(run.failedJoins).toEqual([expect.stringContaining(`within ${ENTER_TIMEOUT_MS} ms`)]);
        expect(closedPages).toContain('p4');
        expect(run.participants.map(({ name }) => name)).not.toContain('p4');
    });
});
