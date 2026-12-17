import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessageHandlingPlan } from '@shared/al-contracts/al-policy.ts';

import '../../../setup-browser-indexeddb.ts';
import type { InboundTestRuntime, InboundTestStorage } from '../inbound-runtime-test-fixture.ts';
import { createHeldTrackFixture, readSkips, runSteps, session, type HeldTrackFixtureInput, type Step } from './held-track-steps.ts';

const START_MS = Date.UTC(2026, 11, 17, 12);
const STORAGES: readonly InboundTestStorage[] = ['memory', 'indexeddb'];
const LONG_TTL_MS = 900_000;
/** Longer than the queue's twenty attempts of a retried run take, about five minutes. */
const PAST_THE_RETRIES_MS = 420_000;

let fixtureCount = 0;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START_MS);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

type FixtureOptions = Pick<HeldTrackFixtureInput, 'canDispatchMessage' | 'plan' | 'orderingTrackTtlMs'>;

function createFixture(storage: InboundTestStorage, options: FixtureOptions = {}): InboundTestRuntime {
    fixtureCount += 1;
    return createHeldTrackFixture({
        name: `session-last-timer-${storage}-${fixtureCount}`,
        orderingObserver: 'addressed',
        storage,
        orderingTrackTtlMs: 3_600_000,
        ...options
    });
}

function wait(ms: number, stepMs: number): readonly Step[] {
    return Array.from({ length: Math.ceil(ms / stepMs) }, () => ({ advanceMs: stepMs }));
}

/** The plan of a copy whose hop is not in sync with the room yet: its sender's session is out of presence. */
function toNotInSyncPlan(plan: ALMessageHandlingPlan): ALMessageHandlingPlan {
    return { ...plan, dropReason: 'not yet in sync', dropReasonCode: 'not-yet-in-sync' };
}

/** 1 and 3 arrive, 2 is lost; whatever stops the last timer lasts `blockedMs`; then 4, 5 and 6 arrive in order. */
async function runPastABlockedEnd(fixture: InboundTestRuntime, block: (blocked: boolean) => void, blockedMs: number) {
    await runSteps(fixture, [
        session({ seq: 1, priorSeq: 0, ttlMs: LONG_TTL_MS }),
        session({ seq: 3, priorSeq: 2, ttlMs: LONG_TTL_MS }),
        ...wait(4_000, 1_000)
    ]);
    block(true);
    await runSteps(fixture, wait(blockedMs, 5_000));
    block(false);
    for (const seq of [4, 5, 6]) {
        await runSteps(fixture, [session({ seq, priorSeq: seq - 1, ttlMs: LONG_TTL_MS }), ...wait(20_000, 1_000)]);
    }
}

// D1109's rule for a session's last timer: while any sequence of its range is open, an unfinished timer for it can still
// run; only passing, filling or the track's own end finishes it, and nothing it meets spends attempts towards a dead row.
describe('a session whose last timer cannot end its gap for longer than the queue retries a run', { timeout: 300_000 }, () => {
    // Fifth review of #1185, F1: a refusal `not-yet-in-sync` was answered as a retry, which spent the row's attempts.
    it.each(STORAGES)('on %s, waits while the copy it would enter at is not in sync, and goes on after', async (storage) => {
        let away = false;
        const fixture = createFixture(storage, { plan: (plan) => away ? toNotInSyncPlan(plan) : plan });

        await runPastABlockedEnd(fixture, (blocked) => away = blocked, PAST_THE_RETRIES_MS);

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 3, 4, 5, 6]);
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
    });

    it.each(STORAGES)('on %s, waits while every commit of its end is refused, and goes on after', async (storage) => {
        const fixture = createFixture(storage);
        const store = fixture.stores.admissionStore;
        const commit = store.commitBundle.bind(store);
        let refusing = false;
        vi.spyOn(store, 'commitBundle').mockImplementation(async (bundle) =>
            refusing && bundle.mutations.some((mutation) => mutation.kind === 'set-ordering')
                ? 'conflict'
                : await commit(bundle)
        );

        await runPastABlockedEnd(fixture, (blocked) => refusing = blocked, PAST_THE_RETRIES_MS);

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 3, 4, 5, 6]);
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
    });

    it('waits while the copy it would enter at cannot be read, and goes on after', async () => {
        const fixture = createFixture('memory');
        const store = fixture.stores.admissionStore;
        const read = store.readDeliverySurface.bind(store);
        let unreadable = false;
        vi.spyOn(store, 'readDeliverySurface').mockImplementation(async (reference, nowMs) =>
            unreadable && reference.msgId === '3' ? undefined : await read(reference, nowMs)
        );

        await runPastABlockedEnd(fixture, (blocked) => unreadable = blocked, PAST_THE_RETRIES_MS);

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 3, 4, 5, 6]);
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
    });
});

// Fifth review of #1185, F2: an end that passes a gap waits for the delivery at the position while no one listens; its
// timer lived the track's lifetime from the reveal and expired, so nothing passed the next gap.
describe('a session whose application is away longer than its track lifetime, the sender sending on', { timeout: 300_000 }, () => {
    it.each(STORAGES)('on %s, passes both gaps once the application returns, and delivers what follows', async (storage) => {
        let listening = false;
        const fixture = createFixture(storage, { canDispatchMessage: () => listening, orderingTrackTtlMs: 60_000 });
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0, ttlMs: LONG_TTL_MS }),
            session({ seq: 3, priorSeq: 2, ttlMs: 2_000 }),
            { advanceMs: 3_000 }
        ]);
        await runSteps(fixture, [session({ seq: 5, priorSeq: 4, ttlMs: 2_000 }), { advanceMs: 3_000 }]);
        // Away about 87 s, past the minute each gap's timer lived from its reveal.
        for (let seq = 6; seq <= 17; seq += 1) {
            listening = seq > 13;
            await runSteps(fixture, [session({ seq, priorSeq: seq - 1, ttlMs: LONG_TTL_MS }), ...wait(9_000, 1_000)]);
        }

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([
            1,
            ...Array.from({ length: 12 }, (_, index) => index + 6)
        ]);
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' },
            { fromSeq: 4, throughSeq: 4, reason: 'gave-up' },
            { fromSeq: 5, throughSeq: 5, reason: 'held-message-expired' }
        ]);
    });
});
