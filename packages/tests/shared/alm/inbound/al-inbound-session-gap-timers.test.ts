import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import '../../../setup-browser-indexeddb.ts';
import type { InboundTestRuntime, InboundTestStorage } from '../inbound-runtime-test-fixture.ts';
import {
    createHeldTrackFixture,
    readGapRequests,
    readSkips,
    runSteps,
    session,
    withoutRepair,
    type Step
} from './held-track-steps.ts';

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

/** The attempts each unfinished gap timer row has spent. */
async function readGapTimerAttempts(fixture: InboundTestRuntime): Promise<readonly number[]> {
    const { workQueue, admissionStore } = fixture.stores;
    const attempts: number[] = [];
    for (const key of await workQueue.getAllKeys()) {
        const entry = await workQueue.getItem(key);
        if (
            entry !== undefined && entry !== null && entry.status !== EntityStatus.COMPLETED &&
            decodeALInboundWorkEntry(entry, admissionStore.namespace).payload.kind === 'renew-gap'
        ) {
            attempts.push(entry.dequeueAudit.attempts);
        }
    }
    return attempts;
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

// Third review of #1185, finding 1: a filled timer hands on a run no live copy is held behind, so the run still ends.
describe('a session whose held copy behind a gap expired before the gap below filled', { timeout: 60_000 }, () => {
    it.each(STORAGES)('on %s, still delivers 5, 6 and 7 after 4, whose record said 3 was for others, expired', async (storage) => {
        const fixture = createFixture(storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 4, priorSeq: 2, ttlMs: 300 }),
            { advanceMs: 400 },
            session({ seq: 2, priorSeq: 1 }),
            ...wait(5_000, 1_000),
            session({ seq: 5, priorSeq: 4 }),
            session({ seq: 6, priorSeq: 5 }),
            ...wait(30_000, 1_000),
            session({ seq: 7, priorSeq: 6 }),
            ...wait(30_000, 1_000)
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 5, 6, 7], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 3, throughSeq: 3, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'held-message-expired' }
        ]);
    });

    it('delivers 7 after two such gaps, the lower filled late', async () => {
        const fixture = createFixture('memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: 300 }),
            session({ seq: 6, priorSeq: 4, ttlMs: 300 }),
            { advanceMs: 1_000 },
            session({ seq: 2, priorSeq: 1 }),
            { advanceMs: 1_000 },
            session({ seq: 4, priorSeq: 3 }),
            ...wait(30_000, 1_000),
            session({ seq: 7, priorSeq: 6 }),
            ...wait(30_000, 1_000)
        ]);

        expect(outcome.delivered.at(-1)).toBe(7);
        expect(outcome.resynchronized).toEqual([]);
    });
});

// Third review of #1185, finding 2: a last timer ends every piece of its own range in one run, and spends no attempt
// for an end that committed, so a burst that breaks into many pieces neither stops the conversation nor lets copies
// that arrived in time expire.
describe('a session whose one gap breaks into many pieces', { timeout: 60_000 }, () => {
    it('gives up the 29 pieces of a 58-message gap in one run and goes on, every copy that arrived delivered', async () => {
        const fixture = createFixture('memory');
        const ttlMs = 30_000;
        const repaired = Array.from({ length: 29 }, (_, index) => 2 * index + 3);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0, ttlMs }),
            session({ seq: 60, priorSeq: 59, ttlMs }),
            { advanceMs: 500 },
            ...repaired.map((seq) => session({ seq, priorSeq: seq - 1, ttlMs }))
        ]);
        // Built now, so each later copy lives long enough to arrive.
        const steps: Step[] = [];
        for (let seq = 61; seq <= 80; seq += 1) {
            steps.push({ advanceMs: 2_000 }, session({ seq, priorSeq: seq - 1, ttlMs: LONG_TTL_MS }));
        }
        const outcome = await runSteps(fixture, steps);

        expect(outcome.delivered).toEqual([1, ...repaired, ...Array.from({ length: 21 }, (_, index) => 60 + index)]);
        expect(readSkips(fixture).every((skip) => skip.reason === 'gave-up')).toBe(true);
        expect(readSkips(fixture)).toHaveLength(29);
    });

    it('spends no attempt when an end that committed must wait for the delivery at the position', async () => {
        let listening = false;
        const fixture = createFixture('memory', () => listening);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 5, priorSeq: 4, ttlMs: 300 }),
            { advanceMs: 500 },
            session({ seq: 3, priorSeq: 2 }),
            ...wait(9_000, 250)
        ]);
        const attempts = await readGapTimerAttempts(fixture);
        listening = true;
        const outcome = await runSteps(fixture, wait(2_000, 250));

        expect(attempts).toEqual([0]);
        expect(outcome).toEqual({ delivered: [1, 3], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'gave-up' },
            { fromSeq: 5, throughSeq: 5, reason: 'held-message-expired' }
        ]);
    });
});

// Third review of #1185, finding 3: a timer over the track's start asks, as on `main`, when no live copy is held at all;
// with a live copy held it asks only where one of them asks for repair (D1109).
describe('a session whose gap at the track\'s start has no live copy held', { timeout: 60_000 }, () => {
    it('asks again for a lost 1 after the short-lived 2 that revealed it expired, and delivers the repair', async () => {
        const fixture = createFixture('memory');
        await runSteps(fixture, [session({ seq: 2, priorSeq: 1, ttlMs: 800 }), ...wait(1_000, 1_000)]);
        const outcome = await runSteps(fixture, [session({ seq: 1, priorSeq: 0 })]);

        expect(readGapRequests(fixture)).toEqual(['nack 2 #1', 'repair 2 #1', 'nack 2 #2', 'repair 2 #2']);
        expect(outcome).toEqual({ delivered: [1], resynchronized: [] });
    });

    it('asks for the start a short-lived copy without repair or record revealed, once that copy expired', async () => {
        const fixture = createFixture('memory');
        const unrecorded = { ...session({ seq: 3, priorSeq: 2, ttlMs: 500 }), ordering: { orderingKey: 'chat', seq: 3 } };
        await runSteps(fixture, [withoutRepair(unrecorded), ...wait(8_000, 1_000)]);

        expect(readGapRequests(fixture)).toEqual(['nack 3 #2', 'repair 3 #2', 'nack 3 #3', 'repair 3 #3']);
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 1, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }
        ]);
    });

    it('asks nothing for the start while a live copy without repair is held', async () => {
        const fixture = createFixture('memory');
        await runSteps(fixture, [withoutRepair(session({ seq: 2, priorSeq: 1 })), ...wait(8_000, 1_000)]);

        expect(readGapRequests(fixture)).toEqual([]);
        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([2]);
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
