import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import '../../../setup-browser-indexeddb.ts';
import type { InboundTestRuntime, InboundTestStorage } from '../inbound-runtime-test-fixture.ts';
import { createHeldTrackFixture, readGapRequests, readSkips, runSteps, session, type Step } from './held-track-steps.ts';

const START_MS = Date.UTC(2026, 11, 16, 12);
const STORAGES: readonly InboundTestStorage[] = ['memory', 'indexeddb'];
const LONG_TTL_MS = 900_000;

let fixtureCount = 0;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START_MS);
});

afterEach(() => {
    vi.useRealTimers();
});

function createFixture(storage: InboundTestStorage, canDispatchMessage?: (msg: ALMessage) => boolean): InboundTestRuntime {
    fixtureCount += 1;
    return createHeldTrackFixture({
        name: `session-gap-timers-${storage}-${fixtureCount}`,
        orderingObserver: 'addressed',
        storage,
        canDispatchMessage,
        // The product's track lifetime from the last progress (al-runtime-stores.ts), which a waiting timer lives for.
        orderingTrackTtlMs: 3_600_000
    });
}

function wait(ms: number, stepMs: number): readonly Step[] {
    return Array.from({ length: Math.ceil(ms / stepMs) }, () => ({ advanceMs: stepMs }));
}

// D1109: at a session each gap held copies wait behind has one live timer, its own, and is given up no earlier than its
// own last timer, 7 s after it opened at a stretch of 1.
describe('a session with several gaps open', { timeout: 60_000 }, () => {
    it.each(STORAGES)('on %s, still delivers a 4 that arrives 6.5 s after its gap opened, once a late 2 filled the gap below', async (storage) => {
        const fixture = createFixture(storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            { advanceMs: 980 },
            session({ seq: 5, priorSeq: 4 }),
            session({ seq: 2, priorSeq: 1 }),
            { advanceMs: 5_500 },
            session({ seq: 4, priorSeq: 3 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 3, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([]);
    });

    it('gives the 4 up 7 s after its gap opened, not when the filled gap below hands on', async () => {
        const fixture = createFixture('memory');
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            { advanceMs: 980 },
            session({ seq: 5, priorSeq: 4 }),
            session({ seq: 2, priorSeq: 1 }),
            ...wait(5_750, 250)
        ]);
        // runSteps lets the lane run on for a second after its steps: 6.75 s after 4's gap opened.
        expect(readSkips(fixture)).toEqual([]);

        const outcome = await runSteps(fixture, wait(500, 250));

        expect(outcome).toEqual({ delivered: [1, 2, 3, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 4, throughSeq: 4, reason: 'gave-up' }]);
    });

    it('asks for each lost message once when every one arrives within a second, as the WS server and main do', async () => {
        const fixture = createFixture('memory');
        const lost = new Set([3, 4, 9, 15, 16, 17, 22, 30, 31, 38, 44, 45, 51, 57, 58]);
        const steps: Step[] = [];
        for (let seq = 1; seq <= 66; seq += 1) {
            if (seq <= 60 && !lost.has(seq)) {
                steps.push(session({ seq, priorSeq: seq - 1 }));
            }
            const late = seq - 6;
            if (lost.has(late)) {
                steps.push(session({ seq: late, priorSeq: late - 1 }));
            }
            steps.push({ advanceMs: 100 });
        }
        const outcome = await runSteps(fixture, [...steps, ...wait(12_000, 1_000)]);

        expect(outcome.delivered).toEqual(Array.from({ length: 60 }, (_, index) => index + 1));
        expect(readSkips(fixture)).toEqual([]);
        expect(readGapRequests(fixture).every((request) => request.endsWith('#1'))).toBe(true);
    });

    it('gives forty gaps opened together up within two seconds of their own last timers', async () => {
        const fixture = createFixture('memory');
        const copies = Array.from({ length: 40 }, (_, index) => 2 * index + 3);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0, ttlMs: LONG_TTL_MS }),
            ...copies.map((seq) => session({ seq, priorSeq: seq - 1, ttlMs: LONG_TTL_MS })),
            ...wait(7_000, 250)
        ]);
        await runSteps(fixture, wait(1_000, 250));

        expect(fixture.deliveredMessages).toHaveLength(41);
        expect(readSkips(fixture)).toHaveLength(40);
    });
});

describe('a session whose application is away', { timeout: 60_000 }, () => {
    it.each(STORAGES)('on %s, still ends the hold and goes on once the application returns after seven minutes', async (storage) => {
        let listening = false;
        const fixture = createFixture(storage, () => listening);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0, ttlMs: LONG_TTL_MS }),
            session({ seq: 3, priorSeq: 2, ttlMs: 2_000 }),
            ...wait(420_000, 30_000)
        ]);
        listening = true;
        const outcome = await runSteps(fixture, [
            ...wait(5_000, 1_000),
            session({ seq: 4, priorSeq: 3 }),
            session({ seq: 5, priorSeq: 4 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }
        ]);
    });
});
