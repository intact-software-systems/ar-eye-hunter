import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../setup-browser-indexeddb.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';
import {
    createHeldTrackFixture,
    readSkips,
    RENEWAL_SCHEDULE,
    runSteps,
    session,
    wsLeg,
    type Outcome,
    type Step
} from './held-track-steps.ts';

const START_MS = Date.UTC(2026, 11, 12, 12);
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

// Rule 2 of D1109: at a browser session a release or a hold's end that reaches a held copy that expired or that a newer
// message of its supersedence key replaced passes it, completes the track's progress through it, and goes on to the next.
// Each step drains to quiet, and a refused dispatch retries on the machine's clock: IndexedDB runs take seconds under load.
describe('a session that reaches a held copy that expired or was replaced', { timeout: 20_000 }, () => {
    it.each(STORAGES)('on %s, passes a copy that expired while held, at the top of the released run (SE8)', async (storage) => {
        const fixture = createFixture('addressed', storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            session({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
            { advanceMs: 3_000 },
            session({ seq: 2, priorSeq: 1 }),
            session({ seq: 5, priorSeq: 4 }),
            session({ seq: 6, priorSeq: 5 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 3, 5, 6], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 4, throughSeq: 4, reason: 'held-message-expired' }]);
    });

    it.each(STORAGES)('on %s, passes a copy that expired while held, inside the released run (SE6)', async (storage) => {
        const fixture = createFixture('addressed', storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: SHORT_TTL_MS }),
            session({ seq: 4, priorSeq: 3 }),
            { advanceMs: 3_000 },
            session({ seq: 2, priorSeq: 1 }),
            session({ seq: 5, priorSeq: 4 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }]);
    });

    it('passes the expired copy that follows the arriving copy itself (H3)', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: SHORT_TTL_MS }),
            { advanceMs: 3_000 },
            session({ seq: 2, priorSeq: 1 }),
            session({ seq: 4, priorSeq: 3 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 4], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }]);
    });

    it.each(STORAGES)('on %s, passes a copy that expires after its release committed and before the release runs', async (storage) => {
        let secondHeld = true;
        const fixture = createFixture('addressed', storage, (msg) => !secondHeld || msg.ordering?.seq !== 2);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: SHORT_TTL_MS }),
            session({ seq: 2, priorSeq: 1 }),
            { advanceMs: 3_000 }
        ]);
        expect(fixture.deliveredMessages.map((message) => message.ordering?.seq)).toEqual([1]);

        secondHeld = false;
        const outcome = await runSteps(fixture, [{ advanceMs: 1_000 }, session({ seq: 4, priorSeq: 3 })]);

        expect(outcome).toEqual({ delivered: [1, 2, 4], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }]);
    });

    it('gives up a gap and passes a held copy that a newer message of its key replaced (H1)', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            session({ seq: 4, priorSeq: 3, supersedenceKey: 'feed' }),
            session({ seq: 5, priorSeq: 4, supersedenceKey: 'feed' }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 6, priorSeq: 5 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 5, 6], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 4, throughSeq: 4, reason: 'held-message-replaced' },
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' }
        ]);
    });

    it.each(STORAGES)('on %s, gives up a gap and passes a held copy that expired (H2)', async (storage) => {
        const fixture = createFixture('addressed', storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            session({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
            session({ seq: 5, priorSeq: 4 }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 6, priorSeq: 5 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 5, 6], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'held-message-expired' }
        ]);
    });

    it('gives up a gap below a held run whose first copy a newer message of its key replaced (H4)', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, supersedenceKey: 'feed' }),
            session({ seq: 4, priorSeq: 3, supersedenceKey: 'feed' }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 5, priorSeq: 4 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-replaced' },
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' }
        ]);
    });
});

// D1109: a session names a track by its admitted copies, so a skip stated by the track's key alone can be reported.
describe('a session told of each ordered copy it admitted', () => {
    it('is told of every admitted copy, and of the replacing copy before the skip its admission states', async () => {
        const events: string[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'addressed',
            stores: createInboundTestStores({ namespace: 'held-slot-pass-told', storage: 'memory', observer: createPassThroughIndexedDbOperationObserver() }),
            random: () => 0,
            effectWorkerId: 'held-slot-pass-told',
            onOrderedAdmission: (msg) => events.push(`told ${msg.ordering?.seq}`),
            onDiagnostic: (event) => {
                if (event.kind === 'ordering-skip') {
                    events.push(`skipped ${event.fromSeq}-${event.throughSeq} ${event.reason}`);
                }
            }
        });

        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, supersedenceKey: 'feed' }),
            session({ seq: 4, priorSeq: 3, supersedenceKey: 'feed' })
        ]);

        expect(events).toEqual(['told 1', 'told 3', 'told 4', 'skipped 3-3 held-message-replaced']);
    });

    it('is not told again of a duplicate copy', async () => {
        const told: (number | undefined)[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'addressed',
            stores: createInboundTestStores({
                namespace: 'held-slot-pass-refused',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            random: () => 0,
            effectWorkerId: 'held-slot-pass-refused',
            onOrderedAdmission: (msg) => told.push(msg.ordering?.seq)
        });

        await runSteps(fixture, [session({ seq: 1, priorSeq: 0 }), session({ seq: 1, priorSeq: 0 }), ...RENEWAL_SCHEDULE]);

        expect(told).toEqual([1]);
    });
});

// The WS server observes every track and is out of D1109's scope, and it states no skip. For E8 and E9 it steps over the
// expired sequence, which no stored slot holds, and delivers the rest in order (D1106, ruled 2026-12-15: "No write, fix
// the check"); H8 and the unfilled gap stay as on `main`.
describe('the WS server, for the same shapes', () => {
    it.each(
        [
            {
                name: 'E8: the copy at the top of the released run expired while held',
                steps: () => [
                    wsLeg({ seq: 1, priorSeq: 0 }),
                    wsLeg({ seq: 3, priorSeq: 2 }),
                    wsLeg({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
                    { advanceMs: 3_000 },
                    wsLeg({ seq: 2, priorSeq: 1 }),
                    wsLeg({ seq: 5, priorSeq: 4 }),
                    wsLeg({ seq: 6, priorSeq: 5 })
                ],
                outcome: { delivered: [1, 2, 3, 5, 6], resynchronized: [] }
            },
            {
                name: 'E9: as E8, the next copy naming the copy below the expired one',
                steps: () => [
                    wsLeg({ seq: 1, priorSeq: 0 }),
                    wsLeg({ seq: 3, priorSeq: 2 }),
                    wsLeg({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
                    { advanceMs: 3_000 },
                    wsLeg({ seq: 2, priorSeq: 1 }),
                    wsLeg({ seq: 5, priorSeq: 3 }),
                    wsLeg({ seq: 6, priorSeq: 5 })
                ],
                outcome: { delivered: [1, 2, 3, 5, 6], resynchronized: [] }
            },
            {
                name: 'H8: a held start with a replaced and an expired copy, ended by the bounded hold',
                steps: () => [
                    wsLeg({ seq: 2, priorSeq: 1 }),
                    wsLeg({ seq: 3, priorSeq: 2, supersedenceKey: 'feed' }),
                    wsLeg({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
                    wsLeg({ seq: 6, priorSeq: 5 }),
                    wsLeg({ seq: 7, priorSeq: 4 }),
                    wsLeg({ seq: 8, priorSeq: 7, supersedenceKey: 'feed' }),
                    ...RENEWAL_SCHEDULE,
                    { advanceMs: 10_000 },
                    { advanceMs: 10_000 },
                    wsLeg({ seq: 9, priorSeq: 8 })
                ],
                outcome: { delivered: [2], resynchronized: [] }
            },
            {
                name: 'a gap above a delivered position that its sender never fills',
                steps: () => [
                    wsLeg({ seq: 1, priorSeq: 0 }),
                    wsLeg({ seq: 3, priorSeq: 2 }),
                    ...RENEWAL_SCHEDULE,
                    { advanceMs: 20_000 },
                    wsLeg({ seq: 4, priorSeq: 3 })
                ],
                outcome: { delivered: [1], resynchronized: [] }
            }
        ] satisfies readonly { name: string; steps: () => readonly Step[]; outcome: Outcome; }[]
    )('$name', async ({ steps, outcome }) => {
        const fixture = createFixture('every-track', 'memory');

        expect(await runSteps(fixture, steps())).toEqual(outcome);
        expect(readSkips(fixture)).toEqual([]);
    });
});

function createFixture(
    orderingObserver: ALOrderingObserver,
    storage: InboundTestStorage,
    canDispatchMessage?: (msg: ALMessage) => boolean
): InboundTestRuntime {
    fixtureCount += 1;
    return createHeldTrackFixture({ name: `held-slot-pass-${fixtureCount}`, orderingObserver, storage, canDispatchMessage });
}
