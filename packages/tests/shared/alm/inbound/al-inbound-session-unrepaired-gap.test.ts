import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import '../../../setup-browser-indexeddb.ts';
import { INBOUND_TEST_SOURCE, type InboundTestRuntime, type InboundTestStorage } from '../inbound-runtime-test-fixture.ts';
import {
    bestEffort,
    createHeldTrackFixture,
    readGapRequests,
    readSkips,
    RENEWAL_SCHEDULE,
    runSteps,
    session,
    withoutRepair,
    type Step
} from './held-track-steps.ts';

const START_MS = Date.UTC(2026, 11, 16, 12);
const SHORT_TTL_MS = 2_000;
const STORAGES: readonly InboundTestStorage[] = ['memory', 'indexeddb'];

let fixtureCount = 0;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START_MS);
});

afterEach(() => {
    vi.useRealTimers();
});

// Ruled 2026-12-16, "Give up here too": a page gives a message missing from an ordered conversation sent without repair
// up after the same 7 to 10.5 s as any other, asks nobody for it, tells the app and delivers the rest in order.
describe('a session whose ordered conversation is sent without repair', { timeout: 30_000 }, () => {
    it.each(STORAGES)('on %s, gives up the lost 2 behind 3 and 4 without asking for it', async (storage) => {
        const fixture = createFixture(storage);
        const outcome = await runSteps(fixture, [
            unrepaired(1),
            unrepaired(3),
            unrepaired(4),
            ...RENEWAL_SCHEDULE,
            unrepaired(5)
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
        expect(readGapRequests(fixture)).toEqual([]);
    });

    it('gives up the gap after the copy it entered at, a no-repair track owing no start', async () => {
        const fixture = createFixture('memory');
        const outcome = await runSteps(fixture, [unrepaired(2), unrepaired(4), ...RENEWAL_SCHEDULE, unrepaired(5)]);

        expect(outcome).toEqual({ delivered: [2, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 3, throughSeq: 3, reason: 'gave-up' }]);
        expect(readGapRequests(fixture)).toEqual([]);
    });

    it('gives up a gap revealed by copies whose record names no prior for the page', async () => {
        const fixture = createFixture('memory');
        const outcome = await runSteps(fixture, [
            unrepaired(1),
            withoutPrior(unrepaired(3)),
            ...RENEWAL_SCHEDULE,
            withoutPrior(unrepaired(4))
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 4], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
        expect(readGapRequests(fixture)).toEqual([]);
    });

    it('gives up a second gap at its own last timer', async () => {
        const fixture = createFixture('memory');
        await runSteps(fixture, [unrepaired(1), unrepaired(3), ...seconds(4), unrepaired(5)]);
        const atFirstEnd = await runSteps(fixture, seconds(3));

        expect(atFirstEnd).toEqual({ delivered: [1, 3], resynchronized: [] });

        const outcome = await runSteps(fixture, [...seconds(5), unrepaired(6)]);

        expect(outcome).toEqual({ delivered: [1, 3, 5, 6], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'gave-up' }
        ]);
        expect(readGapRequests(fixture)).toEqual([]);
    });

    it('delivers a 2 that arrives before the give-up, and states nothing', async () => {
        const fixture = createFixture('memory');
        const outcome = await runSteps(fixture, [unrepaired(1), unrepaired(3), ...seconds(3), unrepaired(2)]);

        expect(outcome).toEqual({ delivered: [1, 2, 3], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([]);
        expect(readGapRequests(fixture)).toEqual([]);
    });

    it('states the held 3 expired when it expires before the give-up of 2', async () => {
        const fixture = createFixture('memory');
        const outcome = await runSteps(fixture, [
            unrepaired(1),
            withoutRepair(session({ seq: 3, priorSeq: 2, ttlMs: SHORT_TTL_MS })),
            unrepaired(4),
            ...RENEWAL_SCHEDULE,
            unrepaired(5)
        ]);

        expect(outcome).toEqual({ delivered: [1, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }
        ]);
        expect(readGapRequests(fixture)).toEqual([]);
    });

    it('states the held 3 replaced when a newer message of its key arrives before the give-up of 2', async () => {
        const fixture = createFixture('memory');
        const outcome = await runSteps(fixture, [
            unrepaired(1),
            withoutRepair(session({ seq: 3, priorSeq: 2, supersedenceKey: 'feed' })),
            withoutRepair(session({ seq: 4, priorSeq: 3, supersedenceKey: 'feed' })),
            ...RENEWAL_SCHEDULE,
            unrepaired(5)
        ]);

        expect(outcome).toEqual({ delivered: [1, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-replaced' },
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' }
        ]);
        expect(readGapRequests(fixture)).toEqual([]);
    });

    it('gives the gap up on a page that opens while its timer waits, after the page that held 3 closed', async () => {
        const name = 'session-unrepaired-gap-reload';
        const before = createHeldTrackFixture({ name, orderingObserver: 'addressed', storage: 'indexeddb' });
        await runSteps(before, [unrepaired(1), unrepaired(3)]);
        await before.runtime.dispose();
        vi.setSystemTime(Date.now() + 2_000);
        const after = createHeldTrackFixture({ name, orderingObserver: 'addressed', storage: 'indexeddb' });
        const outcome = await runSteps(after, [...RENEWAL_SCHEDULE, unrepaired(4)]);

        expect(outcome).toEqual({ delivered: [3, 4], resynchronized: [] });
        expect(readSkips(after)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
        expect([...readGapRequests(before), ...readGapRequests(after)]).toEqual([]);
    });
});

// One copy without repair revealed the gap and armed no timer, so every later copy found the gap already timed and the
// conversation stopped: delivered [1], nothing told, over 57 later at-least-once sends.
describe('a session whose conversation mixes copies with and without repair', { timeout: 30_000 }, () => {
    it.each(STORAGES)('on %s, gives up 2, revealed by a best-effort 3, and still asks for it for the 4 held after', async (storage) => {
        const fixture = createFixture(storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            bestEffort(session({ seq: 3, priorSeq: 2 })),
            session({ seq: 4, priorSeq: 3 }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 5, priorSeq: 4 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
        expect(readGapRequests(fixture)).toEqual([
            'nack 4 #1',
            'repair 4 #1',
            'nack 3 #2',
            'repair 3 #2',
            'nack 3 #3',
            'repair 3 #3'
        ]);
    });

    it('asks while a copy that asks for repair is held behind the gap, and stops once only copies without it are', async () => {
        const fixture = createFixture('memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: SHORT_TTL_MS }),
            unrepaired(4),
            ...RENEWAL_SCHEDULE,
            unrepaired(5)
        ]);

        expect(outcome).toEqual({ delivered: [1, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }
        ]);
        expect(readGapRequests(fixture)).toEqual(['nack 3 #1', 'repair 3 #1', 'nack 3 #2', 'repair 3 #2']);
    });

    it('gives up a gap at the track start and one a copy without repair revealed above it', async () => {
        const fixture = createFixture('memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 3, priorSeq: 2 }),
            unrepaired(5),
            ...RENEWAL_SCHEDULE,
            ...seconds(8),
            session({ seq: 6, priorSeq: 5 })
        ]);

        expect(outcome).toEqual({ delivered: [3, 5, 6], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 1, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'gave-up' }
        ]);
        expect(readGapRequests(fixture).filter((request) => !request.includes(' 3 #'))).toEqual([]);
    });
});

// D1109's entry rule, as on `main`: a first copy that owes no start enters the track at itself, and nothing below it is
// told, also where an earlier copy arrived first but could not be saved: its retry finds it stale or superseded.
describe('a session whose first copy arrived but could not be saved before the next copy entered', () => {
    it.each([
        ['sent without repair', unrepaired(1), unrepaired(2), 'Ordering runtime rejected message as stale'],
        [
            'of one latest-wins key',
            session({ seq: 1, priorSeq: 0, supersedenceKey: 'feed' }),
            session({ seq: 2, priorSeq: 1, supersedenceKey: 'feed' }),
            'Message superseded by 2'
        ]
    ])('%s, enters at 2 and drops the retried 1 untold', async (_form, first, second, rejection) => {
        const fixture = createFixture('memory');
        const refusal = vi.spyOn(fixture.stores.admissionStore, 'commitBundle').mockResolvedValue('conflict');
        await fixture.runtime.admitIncomingMessage(first, INBOUND_TEST_SOURCE);
        refusal.mockRestore();
        const outcome = await runSteps(fixture, [second, ...seconds(15)]);

        expect(outcome).toEqual({ delivered: [2], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([]);
        expect(readAdmissionOutcomes(fixture, '1')).toEqual(['pending pending-admission', `rejected ${rejection}`]);
    });
});

function createFixture(storage: InboundTestStorage): InboundTestRuntime {
    fixtureCount += 1;
    return createHeldTrackFixture({ name: `session-unrepaired-gap-${fixtureCount}`, orderingObserver: 'addressed', storage });
}

/** The sender's copy at `seq` after the one before it, sent without repair. */
function unrepaired(seq: number): ALMessage {
    return withoutRepair(session({ seq, priorSeq: seq - 1 }));
}

/** The copy as a sender that recorded nothing for this page sends it: its record names no prior. */
function withoutPrior(msg: ALMessage): ALMessage {
    return { ...msg, ordering: { orderingKey: 'chat', seq: msg.ordering!.seq } };
}

/** The outcome and reason of each admission of the copy with `msgId`, in order. */
function readAdmissionOutcomes(fixture: InboundTestRuntime, msgId: string): readonly string[] {
    return fixture.diagnostics.flatMap((event) => event.kind === 'admission-outcome' && event.msgId === msgId ? [`${event.outcome} ${event.reason}`] : []);
}

function seconds(count: number): readonly Step[] {
    return Array.from({ length: count }, () => ({ advanceMs: 1_000 }));
}
