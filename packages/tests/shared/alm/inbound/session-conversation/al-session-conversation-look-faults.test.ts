import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { toALInboundWorkType } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { Either } from '@shared/resilience/Either.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestBackendStores,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    yieldToStorage,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { createTestDurableWorkOwnership } from '../../session-outbound-test-runtime.ts';
import { session } from '../session-copies.ts';
import {
    admitFirstAndThird,
    advanceEngineTo,
    createPage,
    deliveredSeqs,
    ENGINE_SLACK_MS,
    ENGINE_TEST_TIMEOUT_MS,
    expectAtOrSoonAfter,
    LIST_ROUND_MS,
    overrideAdmissionStore,
    OWNED_BESIDE_ANOTHER_TAB,
    startPage,
    STORAGES,
    T0,
    toGapNackNumbers,
    toNewGapNacks,
    type SentAsk
} from './session-look-pages.ts';

/** How often a look that failed, may not skip, or lost its commit twice looks again. */
const RETRY_MS = 1_000;
/** Looks a lane retrying each second takes over ten seconds, with room for the first and last. */
const LOOKS_IN_TEN_SECONDS_AT_MOST = 12;

afterEach(() => {
    vi.useRealTimers();
});

describe('with the engine started, a conversation its lane cannot look at', { timeout: ENGINE_TEST_TIMEOUT_MS }, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(T0);
    });

    it.each(STORAGES)('on %s, stops no other conversation, is looked at again each second, and asks nothing while its look throws', async (storage) => {
        let failing = true;
        const failedAtMs: number[] = [];
        const stores = overrideAdmissionStore(createStores(storage, 'faults-look'), {
            readOrderingTrack: async (read, input) => {
                if (failing && input.message.msgId.startsWith('bad-')) {
                    failedAtMs.push(Date.now() - T0);
                    throw new Error('look read throws');
                }
                return await read(input);
            }
        });
        const page = await startPage({ name: `faults-look-${storage}`, storage, stores });
        await admitFirstAndThird(page, undefined, 'bad');

        await advanceEngineTo(1_500);
        await admitInOrder(page, 'good', 2);
        await advanceEngineTo(1_500 + ENGINE_SLACK_MS);
        expect(deliveredSeqs(page, 'good')).toEqual([1, 2]);

        await advanceEngineTo(5_000);
        failing = false;
        expect(failedAtMs.length).toBeGreaterThanOrEqual(3);
        expect(failedAtMs.length).toBeLessThanOrEqual(5);
        expect(toGapNackNumbers(page, 'bad')).toEqual([1]);
        expect(readLookFailures(page)).toContainEqual(expect.objectContaining({ stage: 'look', trackKey: trackKeyOf('bad') }));

        await advanceEngineTo(7_000 + ENGINE_SLACK_MS);
        expect(toGapNackNumbers(page, 'bad')).toEqual([1, 3]);
        expect(deliveredSeqs(page, 'bad')).toEqual([1, 3]);
    });

    it.each(STORAGES)('on %s, works its rows and keeps its memory while its list throws, and lists again each second', async (storage) => {
        let failing = true;
        const listedAtMs: number[] = [];
        const stores = overrideAdmissionStore(createStores(storage, 'faults-list'), {
            listConversations: async (list, nowMs) => {
                listedAtMs.push(Date.now() - T0);
                if (failing) {
                    throw new Error('list throws');
                }
                return await list(nowMs);
            }
        });
        const page = await startPage({ name: `faults-list-${storage}`, storage, stores });
        await admitFirstAndThird(page);

        await advanceEngineTo(1_500);
        await admitInOrder(page, 'good', 2);
        await advanceEngineTo(1_500 + ENGINE_SLACK_MS);
        expect(deliveredSeqs(page, 'good')).toEqual([1, 2]);

        await advanceEngineTo(5_000);
        failing = false;
        expect(listedAtMs.length).toBeGreaterThanOrEqual(4);
        expect(listedAtMs.length).toBeLessThanOrEqual(7);
        expect(toGapNackNumbers(page, 'chat')).toEqual([1, 2, 3]);
        expect(readLookFailures(page)).toContainEqual(expect.objectContaining({ stage: 'list', trackKey: null }));

        await advanceEngineTo(7_000 + ENGINE_SLACK_MS);
        expect(deliveredSeqs(page)).toEqual([1, 3]);
    });

    // The gap is opened by a second runtime over the same stores, which tells the looking one nothing: only its list
    // finds the gap, and the list holds the row that does not decode.
    it.each(STORAGES)(
        'on %s, lists every other conversation past an ordering row that does not decode, which it drops, so that conversation\'s next copy is admitted',
        async (storage) => {
            const { backend, stores } = createInboundTestBackendStores({
                namespace: 'faults-corrupt',
                storage,
                observer: createPassThroughIndexedDbOperationObserver()
            });
            const writing = createPage({ name: `faults-corrupt-writing-${storage}`, storage, stores });
            await writing.runtime.admitIncomingMessage(session({ orderingKey: 'bad', seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);
            await backend.write(async (transaction) => {
                await transaction.set(`faults-corrupt:ordering:${trackKeyOf('bad')}`, { lastContiguousSeq: 'not a sequence' });
            });
            const looking = await startPage({ name: `faults-corrupt-looking-${storage}`, storage, stores });
            await admitFirstAndThird(writing);

            await advanceEngineTo(7_000 + ENGINE_SLACK_MS);

            expect([...deliveredSeqs(writing), ...deliveredSeqs(looking)].sort()).toEqual([1, 3]);
            expect(toGapNackNumbers(looking, 'chat').length).toBeGreaterThan(0);
            expect(readLookFailures(looking)).toContainEqual(
                expect.objectContaining({ stage: 'listed-row', trackKey: trackKeyOf('bad') })
            );
            expect(await looking.runtime.admitIncomingMessage(session({ orderingKey: 'bad', seq: 2, priorSeq: 1 }), INBOUND_TEST_SOURCE))
                .toEqual(Either.ofRight({ kind: 'admitted' }));
        }
    );
});

describe('with the engine started, a look that cannot end its gap now', { timeout: ENGINE_TEST_TIMEOUT_MS }, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(T0);
    });

    it.each(STORAGES)('on %s, while the app does not listen, looks again each second, and skips within about a second once it does', async (storage) => {
        let listening = true;
        const readAtMs: number[] = [];
        const stores = overrideAdmissionStore(createStores(storage, 'faults-blocked'), {
            readOrderingTrack: async (read, input) => {
                readAtMs.push(Date.now() - T0);
                return await read(input);
            }
        });
        const page = await startPage({ name: `faults-blocked-${storage}`, storage, stores, canDispatchMessage: () => listening });
        await admitFirstAndThird(page);
        await advanceEngineTo(500);
        listening = false;

        await advanceEngineTo(17_000);
        listening = true;
        let deliveredAtMs: number | undefined;
        await advanceEngineTo(19_000, (atMs) => {
            deliveredAtMs ??= deliveredSeqs(page).includes(3) ? atMs : undefined;
        });

        expect(readAtMs.filter((atMs) => atMs >= 7_000 && atMs < 17_000).length).toBeLessThanOrEqual(
            LOOKS_IN_TEN_SECONDS_AT_MOST
        );
        expect(toGapNackNumbers(page, 'chat')).toEqual([1, 2, 3]);
        expect(deliveredAtMs).toBeLessThanOrEqual(17_000 + RETRY_MS + ENGINE_SLACK_MS);
        expect(deliveredSeqs(page)).toEqual([1, 3]);
    });

    // Each announcement lists the conversations again at the next probe, between the blocked look's seconds.
    it.each(STORAGES)('on %s, while the app does not listen, looks again only each second while another tab announces commits', async (storage) => {
        let listening = true;
        const readAtMs: number[] = [];
        const stores = overrideAdmissionStore(createStores(storage, 'faults-blocked-listed'), {
            readOrderingTrack: async (read, input) => {
                readAtMs.push(Date.now() - T0);
                return await read(input);
            }
        });
        const ownership = createTestDurableWorkOwnership(true);
        const page = await startPage({
            name: `faults-blocked-listed-${storage}`,
            storage,
            stores,
            durableWorkOwnership: ownership,
            canDispatchMessage: () => listening
        });
        await admitFirstAndThird(page);
        await advanceEngineTo(500);
        listening = false;

        await advanceEngineTo(17_000, (atMs) => {
            if (atMs % 250 === 120) {
                ownership.deliver({ workType: toALInboundWorkType('faults-blocked-listed', 'ws'), rows: AL_WORK_UNDESCRIBED_COMMIT });
            }
        });

        expect(readAtMs.filter((atMs) => atMs >= 7_000 && atMs < 17_000).length).toBeLessThanOrEqual(
            LOOKS_IN_TEN_SECONDS_AT_MOST
        );
        expect(deliveredSeqs(page)).toEqual([1]);
    });

    it.each(STORAGES)('on %s, after a lost commit looks again at once, after a second lost one each second', async (storage) => {
        let losing = true;
        const committedAtMs: number[] = [];
        const stores = overrideAdmissionStore(createStores(storage, 'faults-conflict'), {
            commitConversationStep: async (commit, step) => {
                committedAtMs.push(Date.now() - T0);
                return losing ? 'conflict' : await commit(step);
            }
        });
        const page = await startPage({ name: `faults-conflict-${storage}`, storage, stores });
        await admitFirstAndThird(page);

        await advanceEngineTo(11_000);
        losing = false;
        await advanceEngineTo(12_000 + ENGINE_SLACK_MS);

        expectAtOrSoonAfter(committedAtMs[0], 1_000);
        expectAtOrSoonAfter(committedAtMs[1], 1_000);
        expectAtOrSoonAfter(committedAtMs[2], 2_000);
        expect(committedAtMs.filter((atMs) => atMs >= 1_000 && atMs < 11_000).length).toBeLessThanOrEqual(
            LOOKS_IN_TEN_SECONDS_AT_MOST
        );
        expect(deliveredSeqs(page)).toEqual([1, 3]);
    });
});

describe('with the engine started, a lane told nothing of another tab\'s commit', { timeout: ENGINE_TEST_TIMEOUT_MS }, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(T0);
    });

    // The looking lane remembers its gap at 2 to give up at 7 s. The writing runtime, a second tab owning the work too
    // over its own store object on the same database, fills it and opens a gap at 4 whose renewals are due at 4.1 s and
    // 6.1 s, and tells the looking lane nothing: only its list at 6 s finds it. The writing runtime's own first ask may
    // be sent by the looking lane's engine, which runs the shared rows.
    it.each(STORAGES)('on %s, asks at its next list for a gap whose ask is earlier than the look it remembered', async (storage) => {
        const { backend, stores } = createBackendStores(storage, 'faults-earlier');
        const looking = await startPage({
            name: `faults-earlier-looking-${storage}`,
            storage,
            stores,
            durableWorkOwnership: OWNED_BESIDE_ANOTHER_TAB
        });
        const writing = createPage({
            name: `faults-earlier-writing-${storage}`,
            storage,
            stores: createInboundTestStores({
                namespace: 'faults-earlier',
                storage,
                observer: createPassThroughIndexedDbOperationObserver(),
                backend
            })
        });
        await admitFirstAndThird(looking);
        await advanceEngineTo(3_100);
        const known = toNewGapNacks(looking, 0, 0).length;
        await writing.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 2, priorSeq: 1 }), INBOUND_TEST_SOURCE);
        await writing.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 5, priorSeq: 4 }), INBOUND_TEST_SOURCE);

        const asks: SentAsk[] = [];
        await advanceEngineTo(7_000 + ENGINE_SLACK_MS, (atMs) => {
            asks.push(...toNewGapNacks(looking, known + asks.length, atMs));
        });

        const renewals = asks.filter((ask) => ask.number !== 1);
        expect(renewals.map((ask) => ask.number)).toEqual([2, 3]);
        expectAtOrSoonAfter(renewals[0]?.atMs, 2 * LIST_ROUND_MS);
        expectAtOrSoonAfter(renewals[1]?.atMs, 6_100);
    });
});

describe('with the engine started, a lane over the store another runtime of its page commits to', { timeout: ENGINE_TEST_TIMEOUT_MS }, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(T0);
    });

    // As above, but the writing runtime commits to the looking lane's own store object, as the page's other carrier's
    // lane does: the store tells the looking lane of the record at the commit, so the renewal due at 4.1 s goes on time.
    it.each(STORAGES)('on %s, asks on time for a gap the other runtime opened', async (storage) => {
        const stores = createStores(storage, 'faults-told');
        const looking = await startPage({ name: `faults-told-looking-${storage}`, storage, stores });
        const writing = createPage({ name: `faults-told-writing-${storage}`, storage, stores });
        await admitFirstAndThird(looking);
        await advanceEngineTo(3_100);
        const known = toNewGapNacks(looking, 0, 0).length;
        await writing.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 2, priorSeq: 1 }), INBOUND_TEST_SOURCE);
        await writing.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 5, priorSeq: 4 }), INBOUND_TEST_SOURCE);

        const asks: SentAsk[] = [];
        await advanceEngineTo(7_000 + ENGINE_SLACK_MS, (atMs) => {
            asks.push(...toNewGapNacks(looking, known + asks.length, atMs));
        });

        const renewals = asks.filter((ask) => ask.number !== 1);
        expect(renewals.map((ask) => ask.number)).toEqual([2, 3]);
        expectAtOrSoonAfter(renewals[0]?.atMs, 4_100);
        expectAtOrSoonAfter(renewals[1]?.atMs, 6_100);
    });
});

describe('steady admissions, one claimed in every pass of the lane, at 1, 3 and 7 s too', { timeout: ENGINE_TEST_TIMEOUT_MS }, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(T0);
    });

    it('of another conversation defer none of its asks and not its skip', async () => {
        const run = await runPassesWithAdmissions({ name: 'faults-busy-other', heldKey: undefined, untilMs: 7_000 + PASS_MS });

        expect(run.busyAdmittedAtMs).toEqual(expect.arrayContaining([1_000, 3_000, 7_000]));
        expect(run.renewals).toEqual([{ atMs: 1_000, number: 2 }, { atMs: 3_000, number: 3 }]);
        expect(run.deliveredAtMs).toBe(7_000);
    });

    it('of its own conversation defer its asks by nothing and its skip by at most a second', async () => {
        const run = await runPassesWithAdmissions({ name: 'faults-busy-own', heldKey: 'chat', untilMs: 8_000 + PASS_MS });

        expect(run.busyAdmittedAtMs).toEqual(expect.arrayContaining([1_000, 3_000, 7_000]));
        expect(run.renewals).toEqual([{ atMs: 1_000, number: 2 }, { atMs: 3_000, number: 3 }]);
        expect(run.deliveredAtMs).toBeGreaterThanOrEqual(7_000);
        expect(run.deliveredAtMs).toBeLessThanOrEqual(7_000 + RETRY_MS + PASS_MS);
    });
});

/** Copies of its own conversation the second test holds above 3, below the hold limit. */
const HELD_COPIES = 200;
/** How far the clock moves between two passes of the lane, each of which claims one admission. */
const PASS_MS = 20;

interface PassesInput {
    readonly name: string;
    /** With a key, each pass also admits one more copy of that conversation, held above its 3. */
    readonly heldKey: string | undefined;
    readonly untilMs: number;
}

interface PassesRun {
    readonly busyAdmittedAtMs: readonly number[];
    readonly renewals: readonly SentAsk[];
    readonly deliveredAtMs: number | undefined;
}

/**
 * Chat 1 is delivered and its 3 held behind 2. Then, every `PASS_MS` until `untilMs`, one copy of the busy conversation
 * is retained and the lane runs one pass, which claims its admission: so every pass, those at the times the gap asks
 * and gives up included, claims an admission.
 */
async function runPassesWithAdmissions(input: PassesInput): Promise<PassesRun> {
    const busyAdmittedAtMs: number[] = [];
    const page = createPage({
        name: input.name,
        storage: 'memory',
        gateDispatch: async (msg) => {
            if (msg.ordering?.orderingKey === 'busy') {
                busyAdmittedAtMs.push(Date.now() - T0);
            }
        }
    });
    await admitFirstAndThird(page);
    await runInboundWorkDueNow(page);
    const asks = [...toNewGapNacks(page, 0, 0)];
    let deliveredAtMs: number | undefined;
    for (let atMs = PASS_MS, seq = 1; atMs <= input.untilMs; atMs += PASS_MS, seq += 1) {
        vi.setSystemTime(T0 + atMs);
        await page.runtime.retainIncomingMessage(session({ orderingKey: 'busy', seq, priorSeq: seq - 1 }), INBOUND_TEST_SOURCE);
        if (input.heldKey !== undefined && seq < HELD_COPIES) {
            await page.runtime.retainIncomingMessage(session({ orderingKey: input.heldKey, seq: seq + 3, priorSeq: seq + 2 }), INBOUND_TEST_SOURCE);
        }
        await page.queueEngine.runOnce();
        await yieldToStorage();
        asks.push(...toNewGapNacks(page, asks.length, atMs));
        deliveredAtMs ??= deliveredSeqs(page).includes(3) ? atMs : undefined;
    }
    return { busyAdmittedAtMs, renewals: asks.filter((ask) => ask.number !== 1), deliveredAtMs };
}

describe('a lane memory', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(T0);
    });

    // The second runtime over the same stores opens the gap and tells the looking one nothing but that it committed.
    it('lists again once another tab announces a commit, so it asks on time', async () => {
        const stores = createStores('memory', 'faults-forget');
        const ownership = createTestDurableWorkOwnership(true);
        const looking = createPage({ name: 'faults-forget-looking', storage: 'memory', stores, durableWorkOwnership: ownership });
        const writing = createPage({ name: 'faults-forget-writing', storage: 'memory', stores });
        await runInboundWorkDueNow(looking);
        await admitFirstAndThird(writing);
        ownership.deliver({ workType: toALInboundWorkType('faults-forget', 'ws'), rows: AL_WORK_UNDESCRIBED_COMMIT });

        const asks = [];
        for (let atMs = 250; atMs <= 1_500; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(looking);
            asks.push(...toNewGapNacks(looking, asks.length, atMs));
        }

        expect(asks.filter((ask) => ask.number !== 1)).toEqual([{ atMs: 1_000, number: 2 }]);
    });

    it('lists again once the clock moved back past its last list', async () => {
        const stores = createStores('memory', 'faults-clock-back');
        const looking = createPage({ name: 'faults-clock-back-looking', storage: 'memory', stores });
        const writing = createPage({ name: 'faults-clock-back-writing', storage: 'memory', stores });
        vi.setSystemTime(T0 + 60_000);
        await runInboundWorkDueNow(looking);
        vi.setSystemTime(T0);
        await admitFirstAndThird(writing);

        const asks = [];
        for (let atMs = 250; atMs <= 1_500; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(looking);
            asks.push(...toNewGapNacks(looking, asks.length, atMs));
        }

        expect(asks.filter((ask) => ask.number !== 1)).toEqual([{ atMs: 1_000, number: 2 }]);
    });
});

function createStores(storage: InboundTestStorage, namespace: string) {
    return createBackendStores(storage, namespace).stores;
}

function createBackendStores(storage: InboundTestStorage, namespace: string) {
    return createInboundTestBackendStores({ namespace, storage, observer: createPassThroughIndexedDbOperationObserver() });
}

/** `count` copies of `orderingKey`'s conversation, from 1, each naming the one before as its prior. */
async function admitInOrder(page: InboundTestRuntime, orderingKey: string, count: number): Promise<void> {
    for (let seq = 1; seq <= count; seq += 1) {
        await page.runtime.admitIncomingMessage(session({ orderingKey, seq, priorSeq: seq - 1 }), INBOUND_TEST_SOURCE);
    }
}

function trackKeyOf(orderingKey: string): string {
    return toALOrderingTrackKey(session({ orderingKey, seq: 1, priorSeq: 0 }))!;
}

function readLookFailures(page: InboundTestRuntime): readonly LookFailure[] {
    return page.diagnostics.filter((event): event is LookFailure => event.kind === 'session-look-failed');
}

type LookFailure = Extract<ALInboundRuntimeDiagnosticsEvent, Readonly<{ kind: 'session-look-failed'; }>>;
