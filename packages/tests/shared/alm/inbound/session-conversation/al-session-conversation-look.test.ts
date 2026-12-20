import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type {
    ALInboundOrderingTrackRead,
    ReadALInboundOrderingTrackInput
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestBackendStores,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestRuntime
} from '../../inbound-runtime-test-fixture.ts';
import { createTestDurableWorkOwnership } from '../../session-outbound-test-runtime.ts';
import { session } from '../session-copies.ts';
import {
    admitFirstAndThird,
    countTimerRows,
    createPage,
    deliveredSeqs,
    ENGINE_SLACK_MS,
    ENGINE_TEST_TIMEOUT_MS,
    expectAtOrSoonAfter,
    LIST_ROUND_MS,
    OWNED_BESIDE_ANOTHER_TAB,
    runEngineUntilDelivered,
    startPage,
    STORAGES,
    T0,
    toNewGapNacks,
    type SentAsk
} from './session-look-pages.ts';

/** A draw that stretches every interval as far as a stretch may: asks at 1.5 s and 4.5 s, the skip at 10.5 s. */
const MAXIMUM_STRETCH_DRAW = 0.999_999_9;
/** A copy that outlives the track's own lifetime many times over. */
const LONG_TTL_MS = 600_000;
/** The test stores' track lifetime. */
const ORDERING_TRACK_TTL_MS = 60_000;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('a session that holds a copy behind a gap nobody answers, with no timer row', () => {
    it.each(STORAGES)('on %s, asks at 0, 1 and 3 s and delivers the held copy past the gap at 7 s', async (storage) => {
        const page = createPage({ name: `look-running-${storage}`, storage });
        await admitFirstAndThird(page);

        const asks: SentAsk[] = [];
        let deliveredAtMs: number | undefined;
        for (let atMs = 0; atMs <= 8_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(page);
            asks.push(...toNewGapNacks(page, asks.length, atMs));
            deliveredAtMs ??= deliveredSeqs(page).includes(3) ? atMs : undefined;
            expect(await countTimerRows(page)).toBe(0);
        }

        expect(asks).toEqual([{ atMs: 0, number: 1 }, { atMs: 1_000, number: 2 }, { atMs: 3_000, number: 3 }]);
        expect(deliveredAtMs).toBe(7_000);
        expect(deliveredSeqs(page)).toEqual([1, 3]);
    });

    it('after a local-inbox reload, the reloaded page ends the gap the first page opened', async () => {
        const dbName = `look-reload-${crypto.randomUUID()}`;
        const first = createPage({ name: 'look-reload-first', storage: 'indexeddb', dbName });
        await admitFirstAndThird(first, 'local-inbox');
        await runInboundWorkDueNow(first);
        await first.runtime.dispose();

        vi.setSystemTime(T0 + 500);
        const reloaded = createPage({ name: 'look-reload-second', storage: 'indexeddb', dbName });
        await reloaded.runtime.ready();
        let deliveredAtMs: number | undefined;
        for (let atMs = 500; atMs <= 8_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(reloaded);
            deliveredAtMs ??= deliveredSeqs(reloaded).includes(3) ? atMs : undefined;
            expect(await countTimerRows(reloaded)).toBe(0);
        }

        expect(first.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1]);
        expect(deliveredSeqs(reloaded)).toEqual([3]);
        expect(deliveredAtMs).toBe(7_000);
        expect(toNewGapNacks(reloaded, 0, 0).map((ask) => ask.number)).toEqual([2, 3]);
    });
});

describe('with the engine started and nothing woken by hand', { timeout: ENGINE_TEST_TIMEOUT_MS }, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(T0);
    });

    it.each(STORAGES)('on %s, asks at 0, 1 and 3 s and skips the gap at 7 s', async (storage) => {
        const page = await startPage({ name: `look-engine-${storage}`, storage });
        await admitFirstAndThird(page);

        const run = await runEngineUntilDelivered(page, 12_000);

        expect(run.asks.map((ask) => ask.number)).toEqual([1, 2, 3]);
        expectAtOrSoonAfter(run.asks[1]!.atMs, 1_000);
        expectAtOrSoonAfter(run.asks[2]!.atMs, 3_000);
        expectAtOrSoonAfter(run.deliveredAtMs, 7_000);
        expect(run.timerRows).toBe(0);
    });

    it('skips no later than 10.5 s at the longest stretch', async () => {
        const page = await startPage({ name: 'look-engine-stretched', storage: 'memory', random: () => MAXIMUM_STRETCH_DRAW });
        await admitFirstAndThird(page);

        const run = await runEngineUntilDelivered(page, 14_000);

        expect(run.asks.map((ask) => ask.number)).toEqual([1, 2, 3]);
        expectAtOrSoonAfter(run.asks[1]!.atMs, 1_500);
        expectAtOrSoonAfter(run.asks[2]!.atMs, 4_500);
        expectAtOrSoonAfter(run.deliveredAtMs, 10_500);
        expect(run.timerRows).toBe(0);
    });

    // The gap is opened by a second tab owning the work too, over its own store object on the same database, which
    // tells this one's lane nothing: its memory of when to look is wrong until its next list of its conversations.
    it('with a wrong lane memory, asks at most one list round late and skips on time', async () => {
        const opened = createInboundTestBackendStores({
            namespace: 'look-engine-wrong-memory',
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const looking = await startPage({
            name: 'look-engine-wrong-memory-looking',
            storage: 'memory',
            stores: opened.stores,
            durableWorkOwnership: OWNED_BESIDE_ANOTHER_TAB
        });
        const writing = createPage({
            name: 'look-engine-wrong-memory-writing',
            storage: 'memory',
            stores: createInboundTestStores({
                namespace: 'look-engine-wrong-memory',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver(),
                backend: opened.backend
            })
        });
        await admitFirstAndThird(writing);

        const run = await runEngineUntilDelivered(looking, 12_000);

        expect(run.asks.length).toBeGreaterThan(0);
        expect(run.asks[0]!.atMs).toBeLessThanOrEqual(1_000 + LIST_ROUND_MS + ENGINE_SLACK_MS);
        expectAtOrSoonAfter(run.deliveredAtMs, 7_000);
        expect(run.timerRows).toBe(0);
    });

    // The gap is opened by a second runtime over the same store object, as the page's other carrier's lane over its
    // durable store, or over its memory store (the memory pair): the store tells this lane of the record at the commit,
    // so it asks on time.
    it.each(['durable', 'volatile'] as const)('told of another runtime\'s commit on its %s store, asks on time and skips on time', async (kind) => {
        const stores = createInboundTestStores({
            namespace: `look-engine-told-${kind}`,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver(),
            ...(kind === 'volatile' ? { durability: 'volatile' } : {})
        });
        const looking = await startPage({ name: `look-engine-told-${kind}-looking`, storage: 'memory', stores });
        const writing = createPage({ name: `look-engine-told-${kind}-writing`, storage: 'memory', stores });
        await admitFirstAndThird(writing);

        const run = await runEngineUntilDelivered(looking, 12_000);

        expectAtOrSoonAfter(run.asks[0]?.atMs, 1_000);
        expectAtOrSoonAfter(run.deliveredAtMs, 7_000);
        expect(run.timerRows).toBe(0);
    });

    // The gap is opened by a tab that does not own the session's work, over its own store object on the same database,
    // while this tab owns it alone, as under the Locks API: it lists no round, and learns of the record only from the
    // commit the other tab announces.
    it('owning the work alone, told of another tab\'s announced commit, asks on time and skips on time', async () => {
        const opened = createInboundTestBackendStores({
            namespace: 'look-engine-announced',
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const owner = createTestDurableWorkOwnership(true);
        const looking = await startPage({
            name: 'look-engine-announced-looking',
            storage: 'memory',
            stores: opened.stores,
            durableWorkOwnership: owner
        });
        const notOwning = createTestDurableWorkOwnership(false);
        const writing = createPage({
            name: 'look-engine-announced-writing',
            storage: 'memory',
            stores: createInboundTestStores({
                namespace: 'look-engine-announced',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver(),
                backend: opened.backend
            }),
            durableWorkOwnership: notOwning
        });
        await admitFirstAndThird(writing);
        expect(notOwning.announced.length).toBeGreaterThan(0);
        notOwning.announced.forEach((commit) => owner.deliver(commit));

        const run = await runEngineUntilDelivered(looking, 12_000);

        expect(run.asks.map((ask) => ask.number)).toEqual([1, 2, 3]);
        [0, 1_000, 3_000].forEach((dueAtMs, index) => expectAtOrSoonAfter(run.asks[index]?.atMs, dueAtMs));
        expectAtOrSoonAfter(run.deliveredAtMs, 7_000);
        expect(deliveredSeqs(writing)).toEqual([]);
    });
});

describe('a session page that may not deliver yet', () => {
    it('keeps the gap past its give-up, counts nothing, and skips within a second of being able to deliver', async () => {
        let listening = false;
        const page = createPage({ name: 'look-not-listening', storage: 'memory', canDispatchMessage: () => listening });
        await admitFirstAndThird(page);
        listening = true;
        await runInboundWorkDueNow(page);
        listening = false;

        for (let atMs = 250; atMs <= 12_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(page);
        }
        expect(deliveredSeqs(page)).toEqual([1]);
        const asksBeforeListening = toNewGapNacks(page, 0, 0).length;

        listening = true;
        let deliveredAtMs: number | undefined;
        for (let atMs = 12_250; atMs <= 14_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(page);
            deliveredAtMs ??= deliveredSeqs(page).includes(3) ? atMs : undefined;
        }

        expect(deliveredSeqs(page)).toEqual([1, 3]);
        expect(deliveredAtMs).toBeLessThanOrEqual(12_000 + 1_000);
        expect(toNewGapNacks(page, 0, 0).length).toBe(asksBeforeListening);
    });
});

describe('two lanes over one conversation', () => {
    it.each(STORAGES)('on %s, send one ask per due time and skip once', async (storage) => {
        const dbName = `look-two-lanes-${crypto.randomUUID()}`;
        const shared = createInboundTestStores({
            namespace: 'look-two-lanes',
            storage,
            observer: createPassThroughIndexedDbOperationObserver(),
            dbName
        });
        // Two tabs open the same database through stores of their own; two lanes of one page share theirs.
        const secondStores = storage === 'indexeddb'
            ? createInboundTestStores({
                namespace: 'look-two-lanes',
                storage,
                observer: createPassThroughIndexedDbOperationObserver(),
                dbName
            })
            : shared;
        const first = createPage({ name: `look-two-lanes-first-${storage}`, storage, stores: shared });
        const second = createPage({ name: `look-two-lanes-second-${storage}`, storage, stores: secondStores });
        await admitFirstAndThird(first);

        for (let atMs = 250; atMs <= 8_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await Promise.all([runInboundWorkDueNow(first), runInboundWorkDueNow(second)]);
        }

        const renewals = [...toNewGapNacks(first, 0, 0), ...toNewGapNacks(second, 0, 0)]
            .filter((ask) => ask.number !== 1)
            .map((ask) => ask.number)
            .sort();
        expect(renewals).toEqual([2, 3]);
        expect([...deliveredSeqs(first), ...deliveredSeqs(second)].sort()).toEqual([1, 3]);
    });
});

describe('a look whose read an arrival overtook', () => {
    it.each(STORAGES)('on %s, writes nothing and looks again: it asks for nothing more', async (storage) => {
        const dbName = `look-overtaken-${crypto.randomUUID()}`;
        const toStores = () =>
            createInboundTestStores({
                namespace: 'look-overtaken',
                storage,
                observer: createPassThroughIndexedDbOperationObserver(),
                dbName
            });
        const shared = toStores();
        const arriving = createPage({ name: `look-overtaken-arriving-${storage}`, storage, stores: shared });
        await admitFirstAndThird(arriving);
        const held = holdConversationReads(storage === 'indexeddb' ? toStores() : shared);
        const looking = createPage({ name: `look-overtaken-looking-${storage}`, storage, stores: held.stores });

        // The look reads the conversation with its renewal due; 2 arrives and is delivered before the look commits.
        vi.setSystemTime(T0 + 1_000);
        const looked = runInboundWorkDueNow(looking);
        await held.taken;
        await arriving.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 2, priorSeq: 1 }), INBOUND_TEST_SOURCE);
        await runInboundWorkDueNow(arriving);
        held.release();
        await looked;
        for (let atMs = 1_250; atMs <= 8_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await Promise.all([runInboundWorkDueNow(arriving), runInboundWorkDueNow(looking)]);
        }

        // The looking lane may send the arrival's first NACK, a row both lanes can claim; its look asks for nothing.
        expect(toNewGapNacks(looking, 0, 0).filter((ask) => ask.number !== 1)).toEqual([]);
        expect([...deliveredSeqs(arriving), ...deliveredSeqs(looking)].sort()).toEqual([1, 2, 3]);
    });
});

describe('a copy already stored when its gap gives up', () => {
    it.each(STORAGES)('on %s, is admitted before a look may skip past it', async (storage) => {
        const page = createPage({ name: `look-stored-${storage}`, storage });
        await admitFirstAndThird(page);
        for (let atMs = 250; atMs < 7_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(page);
        }

        vi.setSystemTime(T0 + 7_000);
        await page.runtime.retainIncomingMessage(session({ orderingKey: 'chat', seq: 2, priorSeq: 1 }), INBOUND_TEST_SOURCE);
        await runInboundWorkDueNow(page);

        expect(deliveredSeqs(page)).toEqual([1, 2, 3]);
    });
});

describe('a skip whose position passes sequences no delivery after it completes', () => {
    it.each(STORAGES)('on %s, makes the delivery still owed below a skip that releases nothing reach past it', async (storage) => {
        const resyncs: ALInboundResyncRequired[] = [];
        let firstRefused = false;
        const page = createPage({
            name: `look-owed-${storage}`,
            storage,
            onResyncRequired: (resync) => resyncs.push(resync),
            // 1's first dispatch fails, as a transport refusal does: its delivery is still owed when 4 arrives.
            gateDispatch: async (msg) => {
                if (msg.ordering?.seq === 1 && !firstRefused) {
                    firstRefused = true;
                    throw new Error('refused once');
                }
            }
        });
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 3, priorSeq: 2, ttlMs: 5_000 }), INBOUND_TEST_SOURCE);

        // 1's delivery has not run when the look at 7 s gives up 2 and passes the expired 3.
        vi.setSystemTime(T0 + 7_000);
        await runInboundWorkDueNow(page);
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 4, priorSeq: 3 }), INBOUND_TEST_SOURCE);
        for (let atMs = 7_000; atMs <= 20_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(page);
        }

        expect(firstRefused).toBe(true);
        expect(deliveredSeqs(page)).toEqual([1, 4]);
        expect(resyncs).toEqual([]);
    });

    it.each(STORAGES)('on %s, moves the progress past an expired copy an arrival passed, which the released copy waits on', async (storage) => {
        const resyncs: ALInboundResyncRequired[] = [];
        const page = createPage({ name: `look-unowed-${storage}`, storage, onResyncRequired: (resync) => resyncs.push(resync) });
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 2, priorSeq: 1, ttlMs: 500 }), INBOUND_TEST_SOURCE);
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 4, priorSeq: 3 }), INBOUND_TEST_SOURCE);
        vi.setSystemTime(T0 + 1_000);
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);

        for (let atMs = 1_000; atMs <= 8_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(page);
        }

        expect(deliveredSeqs(page)).toEqual([1, 4]);
        expect(resyncs).toEqual([]);
    });
});

describe('a skip that releases a held copy', () => {
    // 3's delivery is held, so the progress read is the look's, not the one its completion writes after it.
    it.each(STORAGES)('on %s, keeps the track\'s progress for as long as the released copy\'s slot', async (storage) => {
        const dispatching = Promise.withResolvers<void>();
        const delivered = Promise.withResolvers<void>();
        const page = createPage({
            name: `look-progress-${storage}`,
            storage,
            gateDispatch: async (msg) => {
                if (msg.ordering?.seq === 3) {
                    dispatching.resolve();
                    await delivered.promise;
                }
            }
        });
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);
        await page.runtime.admitIncomingMessage(
            session({ orderingKey: 'chat', seq: 3, priorSeq: 2, ttlMs: LONG_TTL_MS, durability: 'local-inbox' }),
            INBOUND_TEST_SOURCE
        );
        const held = (await readChatTrack(page)).observations.ordering!.buffered.find((slot) => slot.seq === 3)!;
        const slotRetainedUntilMs = Math.min(T0 + LONG_TTL_MS + AL_INBOUND_WORK_LEASE_MS, held.ownerRetainUntilMs);
        for (let atMs = 250; atMs < 7_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(page);
        }

        vi.setSystemTime(T0 + 7_000);
        const skipped = runInboundWorkDueNow(page);
        await dispatching.promise;
        const progress = (await readChatTrack(page)).observations.deliveryProgress?.value;
        delivered.resolve();
        await skipped;

        expect(slotRetainedUntilMs).toBeGreaterThan(T0 + 7_000 + ORDERING_TRACK_TTL_MS);
        expect(progress?.expireAtTimestamp).toBeGreaterThanOrEqual(slotRetainedUntilMs);
        expect(deliveredSeqs(page)).toEqual([1, 3]);
    });
});

describe('a look that may skip past a held copy', () => {
    // The planner reads the proof verdict its verification wrote: a plan with no verdict before it is told to retry.
    it('verifies the held copy\'s publication proof before it plans it, so it skips at the give-up', async () => {
        const verified = new Set<string>();
        const page = createPage({
            name: 'look-proof',
            storage: 'memory',
            verifyPublicationProof: async (msg) => {
                verified.add(msg.id.msgId);
                return true;
            },
            plan: (plan, msg) => {
                const verifiedNow = verified.delete(msg.id.msgId);
                return verifiedNow ? plan : { ...plan, dropReason: 'proof not verified', dropReasonCode: 'not-yet-in-sync' };
            }
        });
        await admitFirstAndThird(page);

        for (let atMs = 250; atMs <= 7_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(page);
        }

        expect(deliveredSeqs(page)).toEqual([1, 3]);
    });
});

describe('a look\'s step', () => {
    it.each(STORAGES)('on %s, is refused by the store where an admission\'s bundle would be', async (storage) => {
        const page = createPage({ name: `look-validated-${storage}`, storage });
        await admitFirstAndThird(page);
        const track = await readChatTrack(page);
        const held = track.observations.ordering!.buffered.find((slot) => slot.seq === 3)!;

        await expect(page.stores.admissionStore.commitConversationStep({
            admissionExpiresAtMs: null,
            senderId: held.msg.id.senderId,
            observations: track.observations,
            mutations: [{ kind: 'set-buffered', snapshot: { ...held, completesThrough: 2 }, expireAtTimestamp: T0 + 60_000 }],
            durableEffects: []
        })).rejects.toThrow('completion reaches below its own sequence');
    });
});

async function readChatTrack(page: InboundTestRuntime): Promise<ALInboundOrderingTrackRead> {
    const msg = session({ orderingKey: 'chat', seq: 3, priorSeq: 2 });
    return await page.stores.admissionStore.readOrderingTrack({
        trackKey: toALOrderingTrackKey(msg)!,
        orderingObserver: 'addressed',
        message: { senderId: msg.id.senderId, msgId: msg.id.msgId },
        nowMs: Date.now()
    });
}

interface HeldConversationReads {
    readonly stores: ALInboundRuntimeStores;
    /** Settles once a look has read a conversation and is held before it computes. */
    readonly taken: Promise<void>;
    release(): void;
}

/** Stores whose track reads wait for `release` once read, so another lane can commit in between. */
function holdConversationReads(stores: ALInboundRuntimeStores): HeldConversationReads {
    const taken = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const store = stores.admissionStore;
    const admissionStore = new Proxy(store, {
        get(target, key) {
            if (key === 'readOrderingTrack') {
                return async (input: ReadALInboundOrderingTrackInput) => {
                    const read = await target.readOrderingTrack(input);
                    taken.resolve();
                    await released.promise;
                    return read;
                };
            }
            const member = Reflect.get(target, key, target);
            return typeof member === 'function' ? member.bind(target) : member;
        }
    });
    return { stores: { ...stores, admissionStore }, taken: taken.promise, release: () => released.resolve() };
}
