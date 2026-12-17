import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ReadALInboundOrderingTrackInput } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    readInboundTestWorkRows,
    runInboundWorkDueNow,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';

const T0 = Date.UTC(2026, 11, 17, 12);
const STORAGES: readonly InboundTestStorage[] = ['memory', 'indexeddb'];
/** How far one step moves the fake clock while a started engine runs by itself. */
const ENGINE_STEP_MS = 20;
/** Turns of the event loop each step gives the store, more than one engine pass needs. */
const STORAGE_TURNS_PER_STEP = 100;
/** Wall-clock time for one engine test: each 20 ms step gives the store its turns, slow on a loaded machine. */
const ENGINE_TEST_TIMEOUT_MS = 30_000;
/** How late a started engine may run a look its lane reported: a few steps, far below the engine's 3 s idle ceiling. */
const ENGINE_SLACK_MS = 200;
/** One round of the lane's list of its conversations: a memory that is wrong costs at most this. */
const LIST_ROUND_MS = 3_000;
/** A draw that stretches every interval as far as a stretch may: asks at 1.5 s and 4.5 s, the skip at 10.5 s. */
const MAXIMUM_STRETCH_DRAW = 0.999_999_9;

/** One gap request this page sent: when, and its number. */
interface SentAsk {
    readonly atMs: number;
    readonly number: number | undefined;
}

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
            await runDueNow(page);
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
            await runDueNow(reloaded);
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

    // The gap is opened by a second runtime over the same stores, which tells this one's lane nothing: its memory of
    // when to look is wrong until its next list of its conversations.
    it('with a wrong lane memory, asks at most one list round late and skips on time', async () => {
        const stores = createInboundTestStores({
            namespace: 'look-engine-wrong-memory',
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const looking = await startPage({ name: 'look-engine-wrong-memory-looking', storage: 'memory', stores });
        const writing = createPage({ name: 'look-engine-wrong-memory-writing', storage: 'memory', stores });
        await admitFirstAndThird(writing);

        const run = await runEngineUntilDelivered(looking, 12_000);

        expect(run.asks.length).toBeGreaterThan(0);
        expect(run.asks[0]!.atMs).toBeLessThanOrEqual(1_000 + LIST_ROUND_MS + ENGINE_SLACK_MS);
        expectAtOrSoonAfter(run.deliveredAtMs, 7_000);
        expect(run.timerRows).toBe(0);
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
            await runDueNow(page);
        }
        expect(deliveredSeqs(page)).toEqual([1]);
        const asksBeforeListening = toNewGapNacks(page, 0, 0).length;

        listening = true;
        let deliveredAtMs: number | undefined;
        for (let atMs = 12_250; atMs <= 14_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runDueNow(page);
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
            await Promise.all([runDueNow(first), runDueNow(second)]);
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
        const looked = runDueNow(looking);
        await held.taken;
        await arriving.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 2, priorSeq: 1 }), INBOUND_TEST_SOURCE);
        await runDueNow(arriving);
        held.release();
        await looked;
        for (let atMs = 1_250; atMs <= 8_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await Promise.all([runDueNow(arriving), runDueNow(looking)]);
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
            await runDueNow(page);
        }

        vi.setSystemTime(T0 + 7_000);
        await page.runtime.retainIncomingMessage(session({ orderingKey: 'chat', seq: 2, priorSeq: 1 }), INBOUND_TEST_SOURCE);
        await runDueNow(page);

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
        await runDueNow(page);
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 4, priorSeq: 3 }), INBOUND_TEST_SOURCE);
        for (let atMs = 7_000; atMs <= 20_000; atMs += 250) {
            vi.setSystemTime(T0 + atMs);
            await runDueNow(page);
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
            await runDueNow(page);
        }

        expect(deliveredSeqs(page)).toEqual([1, 4]);
        expect(resyncs).toEqual([]);
    });
});

interface PageInput {
    readonly name: string;
    readonly storage: InboundTestStorage;
    readonly dbName?: string;
    readonly stores?: CreateInboundTestRuntimeInput['stores'];
    readonly random?: () => number;
    readonly canDispatchMessage?: (msg: ALMessage) => boolean;
    readonly onResyncRequired?: (resync: ALInboundResyncRequired) => void;
    readonly gateDispatch?: (msg: ALMessage) => Promise<void>;
}

function createPage(input: PageInput): InboundTestRuntime {
    return createInboundTestRuntime({
        stores: input.stores ?? createInboundTestStores({
            namespace: 'look',
            storage: input.storage,
            observer: createPassThroughIndexedDbOperationObserver(),
            dbName: input.dbName
        }),
        carrier: 'ws',
        effectWorkerId: input.name,
        random: input.random ?? (() => 0),
        canDispatchMessage: input.canDispatchMessage,
        onResyncRequired: input.onResyncRequired,
        gateDispatch: input.gateDispatch
    });
}

async function startPage(input: PageInput): Promise<InboundTestRuntime> {
    const page = createPage(input);
    page.queueEngine.start();
    onTestFinished(async () => {
        await page.queueEngine.stop();
    });
    await page.runtime.ready();
    return page;
}

/** 1 is delivered; 3, whose record names 2 as its prior, is held behind the gap at 2. */
async function admitFirstAndThird(page: InboundTestRuntime, durability?: 'local-inbox'): Promise<void> {
    await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 1, priorSeq: 0, durability }), INBOUND_TEST_SOURCE);
    await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 3, priorSeq: 2, durability }), INBOUND_TEST_SOURCE);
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
            const value: unknown = Reflect.get(target, key, target);
            return typeof value === 'function' ? value.bind(target) : value;
        }
    });
    return { stores: { ...stores, admissionStore }, taken: taken.promise, release: () => released.resolve() };
}

interface EngineRun {
    readonly asks: readonly SentAsk[];
    readonly deliveredAtMs: number;
    readonly timerRows: number;
}

/** Moves the fake clock in small steps while the started engine runs alone, until 3 is delivered or `untilMs`. */
async function runEngineUntilDelivered(page: InboundTestRuntime, untilMs: number): Promise<EngineRun> {
    const asks: SentAsk[] = [...toNewGapNacks(page, 0, 0)];
    let timerRows = 0;
    while (!deliveredSeqs(page).includes(3) && Date.now() - T0 <= untilMs) {
        await vi.advanceTimersByTimeAsync(ENGINE_STEP_MS);
        await yieldToStorage();
        asks.push(...toNewGapNacks(page, asks.length, Date.now() - T0));
        timerRows = Math.max(timerRows, await countTimerRows(page));
    }
    return { asks, deliveredAtMs: Date.now() - T0, timerRows };
}

function expectAtOrSoonAfter(atMs: number, dueAtMs: number): void {
    expect(atMs).toBeGreaterThanOrEqual(dueAtMs);
    expect(atMs).toBeLessThanOrEqual(dueAtMs + ENGINE_SLACK_MS);
}

/** The gap NACKs this page sent after the first `known`, each stamped `atMs`. */
function toNewGapNacks(page: InboundTestRuntime, known: number, atMs: number): readonly SentAsk[] {
    return page.controlSends.flat().flatMap((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        return control?.type === 'nack' && control.payload.reason === 'gap'
            ? [{ atMs, number: control.payload.gapRequestNumber }]
            : [];
    }).slice(known);
}

function deliveredSeqs(page: InboundTestRuntime): readonly number[] {
    return page.deliveredMessages.flatMap((msg) => msg.ordering?.seq === undefined ? [] : [msg.ordering.seq]);
}

async function countTimerRows(page: InboundTestRuntime): Promise<number> {
    return (await readInboundTestWorkRows(page.stores)).filter((row) => row.payload.kind === 'renew-gap').length;
}

/** Runs what is due now, then lets the control sends a batch publishes after its release reach the page. */
async function runDueNow(page: InboundTestRuntime): Promise<void> {
    await runInboundWorkDueNow(page);
    await yieldToStorage();
}

async function yieldToStorage(): Promise<void> {
    for (let turn = 0; turn < STORAGE_TURNS_PER_STEP; turn += 1) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}
