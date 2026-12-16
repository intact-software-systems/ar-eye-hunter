import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { AL_VOLATILE_SESSION_LIMITS, ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import { createInboundTestRuntime, createInboundTestStores } from '../inbound-runtime-test-fixture.ts';
import { createHeldTrackFixture, readSkips, runSteps, session, type Step } from './held-track-steps.ts';

// The cases the limits page states where a session tells a skip that is not one (D1109): each pins what a page is told.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 16, 12));
});

afterEach(() => {
    vi.useRealTimers();
});

let fixtureCount = 0;

function createFixture() {
    fixtureCount += 1;
    return createHeldTrackFixture({
        name: `session-told-limits-${fixtureCount}`,
        orderingObserver: 'addressed',
        storage: 'memory',
        orderingTrackTtlMs: 3_600_000
    });
}

function wait(ms: number, stepMs: number): readonly Step[] {
    return Array.from({ length: ms / stepMs }, () => ({ advanceMs: stepMs }));
}

describe('a session tells a skip of messages it may have had', { timeout: 60_000 }, () => {
    // A: the volatile receive state dies with the page, so a reloaded page meets the conversation at 41 as a fresh one.
    it('tells a reloaded page that 1 to 40, delivered before the reload, were given up', async () => {
        const fixture = createFixture();
        const outcome = await runSteps(fixture, [
            session({ seq: 41, priorSeq: 40 }),
            { advanceMs: 2_000 },
            session({ seq: 42, priorSeq: 41 }),
            ...wait(8_000, 500),
            session({ seq: 43, priorSeq: 42 })
        ]);

        expect(outcome).toEqual({ delivered: [41, 42, 43], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 1, throughSeq: 40, reason: 'gave-up' }]);
    });

    // B: a `local-inbox` copy and volatile copies of one conversation are held by two stores, each of which waits on a
    // predecessor the other delivered.
    it('tells a conversation mixing local-inbox and volatile copies that delivered 1 and 2 were given up', async () => {
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'addressed',
            stores: createInboundTestStores({
                namespace: 'session-told-limits-durable',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver(),
                orderingTrackTtlMs: 3_600_000
            }),
            volatileStores: createVolatileALInboundRuntimeStores(
                { namespace: 'session-told-limits-volatile' },
                new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS)
            ),
            random: () => 0,
            effectWorkerId: 'session-told-limits'
        });
        const copy = (seq: number, inbox: boolean): ALMessage => {
            const message = session({ seq, priorSeq: seq - 1 });
            return inbox ? { ...message, qos: { ...message.qos!, durability: { algo: 'local-inbox' } } } as ALMessage : message;
        };
        const outcome = await runSteps(fixture, [
            copy(1, false),
            { advanceMs: 500 },
            copy(2, true),
            { advanceMs: 500 },
            copy(3, false),
            ...wait(11_000, 500),
            copy(4, false)
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 3, 4], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 1, throughSeq: 1, reason: 'gave-up' },
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' }
        ]);
    });

    // C: the renewal intervals run on the wall clock, so a page asleep past its last timer gives up when it wakes.
    it('gives 2 up at once when the page wakes from ten minutes asleep, before the repair 1.5 s later', async () => {
        const fixture = createFixture();
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: 900_000 }),
            ...wait(4_000, 500),
            { advanceMs: 600_000 },
            ...wait(1_500, 500),
            session({ seq: 2, priorSeq: 1 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 3], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
    });
});
