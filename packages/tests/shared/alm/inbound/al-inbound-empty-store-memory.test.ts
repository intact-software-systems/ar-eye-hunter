import 'fake-indexeddb/auto';
import { Temporal } from '@js-temporal/polyfill';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import { toALInboundLocalDeliveryEffectId } from '@shared/alm/inbound/al-inbound-effect-intent.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { AL_INBOUND_WORK_LEASE_MS, toALInboundWorkKey, toALInboundWorkType } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { AL_INBOUND_EMPTY_LANE_MEMORY_MS } from '@shared/alm/inbound/lane/al-inbound-empty-lane-memory.ts';
import { computeALSessionLookAtMs } from '@shared/alm/inbound/session-conversation/compute-al-session-conversation.ts';
import {
    ALWAYS_OWNED_AL_DURABLE_WORK,
    type ALDurableWorkOwnership
} from '@shared/alm/work/al-durable-work-ownership.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import type { IndexedDbOperation } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import {
    INBOX_OUTBOX_ENGINE_MAX_IDLE_MS,
    INBOX_OUTBOX_ENGINE_SCHEDULE_JITTER_RATIO,
    InboxOutboxEngine
} from '@shared/services/inbox-outbox-engine.ts';

import {
    createInboundTestBackendStores,
    createInboundTestRuntime,
    INBOUND_TEST_SENDER_PEER_ID,
    yieldToStorage,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime
} from '../inbound-runtime-test-fixture.ts';
import { createTestDurableWorkOwnership } from '../session-outbound-test-runtime.ts';
import { OWNED_BESIDE_ANOTHER_TAB } from './session-conversation/session-look-pages.ts';
import { session } from './session-copies.ts';

const T0 = Date.UTC(2026, 11, 20, 12);
const NAMESPACE = 'empty-store';
/** What one walk of an empty lane reads, a page of each. */
const WALKED_STATUSES = ['NEW', 'RETRY', 'RESERVED'] as const;
const WALK_PAGES = WALKED_STATUSES.length;
/** How far apart the wakes of live frames come on the busy page. */
const FRAME_INTERVAL_MS = 50;
const SOURCES: Readonly<Record<ALDeliveryCarrier, ALInboundMessageRuntime.Source>> = {
    ws: { kind: 'trusted-server' },
    rtc: { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID }
};
const BOTH_DIRECTIONS: readonly (readonly [ALDeliveryCarrier, ALDeliveryCarrier])[] = [['ws', 'rtc'], ['rtc', 'ws']];

type LaneOptions = Partial<Pick<CreateInboundTestRuntimeInput, 'gateDispatch' | 'canDispatchMessage' | 'dispatchOutcome' | 'orderingObserver'>>;

interface PageInput {
    readonly lanes?: Partial<Record<ALDeliveryCarrier, LaneOptions>>;
    readonly ownership?: ALDurableWorkOwnership;
    /** The database of another tab of the session; absent, the page opens its own. */
    readonly backend?: ALAdmissionWorkBackend;
}

/** A browser page: its WS and its RTC runtime over one inbound store object and one engine, which the test drives. */
interface Page extends Readonly<Record<ALDeliveryCarrier, InboundTestRuntime>> {
    readonly engine: InboxOutboxEngine;
    readonly backend: ALAdmissionWorkBackend;
    readonly operations: IndexedDbOperation[];
}

/** Only `Date` stands still: an engine pass and the store take their turns, and no remembered answer grows old. */
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: T0 });
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('a session\'s inbound lane whose durable store holds no row', () => {
    it('reads the store once, and not again while nothing writes to it', async () => {
        const page = await createPage();

        expect(countPages(await runPass(page))).toBeGreaterThanOrEqual(2 * WALK_PAGES);
        expect(await runPass(page)).toEqual([]);
        expect(await runPass(page)).toEqual([]);
    });

    it('walks again once its answer reaches its bound', async () => {
        const page = await createEmptyPage();

        vi.setSystemTime(T0 + AL_INBOUND_EMPTY_LANE_MEMORY_MS - 1);
        expect(await runPass(page)).toEqual([]);
        vi.setSystemTime(T0 + AL_INBOUND_EMPTY_LANE_MEMORY_MS);
        expect(countPages(await runPass(page))).toBe(2 * WALK_PAGES);
    });

    it('remembers again once the row it held is delivered', async () => {
        let hasConsumer = false;
        const page = await createPage({ lanes: { ws: { canDispatchMessage: () => hasConsumer } } });
        await admit(page, 'ws', copy(1));
        await settle(page);
        expect(countPages(await runPass(page)), 'the held row is read').toBe(WALK_PAGES);

        hasConsumer = true;
        await settle(page);

        expect(deliveredSeqs(page.ws)).toEqual([1]);
        expect(await runPass(page)).toEqual([]);
    });

    it('hears no more commits on the store once disposed', async () => {
        const page = await createPage();
        const { admissionStore } = page.ws.stores;
        const subscribe = admissionStore.onConversationsChanged.bind(admissionStore);
        let subscribed = 0;
        vi.spyOn(admissionStore, 'onConversationsChanged').mockImplementation((listener) => {
            const subscription = subscribe(listener);
            subscribed += 1;
            return {
                unsubscribe: () => {
                    subscribed -= 1;
                    subscription.unsubscribe();
                }
            };
        });
        const reconnected = createInboundTestRuntime({ carrier: 'ws', stores: page.ws.stores, effectWorkerId: 'al-inbound:reconnected' });
        expect(subscribed).toBeGreaterThan(0);

        await reconnected.runtime.dispose();

        expect(subscribed).toBe(0);
    });

    it.each(WALKED_STATUSES)('delivers its own commit at once, though it lands before a running walk reads %s', async (status) => {
        const page = await createEmptyPage({ lanes: { ws: { dispatchOutcome: 'retry' } } });
        const resume = await holdWalkBefore(page, 'ws', status);

        await admit(page, 'ws', copy(1));
        await yieldToStorage();
        await resume();

        expect(deliveredSeqs(page.ws)).toEqual([1]);
        // The delivery asked for a retry, so its row stands and each pass reads it.
        await settle(page);
        expect(countPages(await runPass(page))).toBe(WALK_PAGES);
    });
});

describe('a row one carrier\'s lane writes for the other\'s, on one page', () => {
    it.each(BOTH_DIRECTIONS)('is delivered by the next pass: a %s copy releases the copy %s holds', async (filling, holding) => {
        const page = await createPage();
        await admit(page, holding, copy(1));
        await admit(page, holding, copy(3));
        await settle(page);
        expect(deliveredSeqs(page[holding])).toEqual([1]);

        await admit(page, filling, copy(2));
        await vi.waitFor(() => expect(deliveredSeqs(page[filling])).toEqual([2]));
        await yieldToStorage();
        await runPass(page);

        expect(deliveredSeqs(page[holding])).toEqual([1, 3]);
    });

    it.each(BOTH_DIRECTIONS)('is delivered by the next pass though a %s copy releases it while %s walks past it', async (filling, holding) => {
        const page = await createPage();
        await admit(page, holding, copy(1));
        await admit(page, holding, copy(3));
        await settle(page);
        const resume = await holdWalkBefore(page, holding, 'RESERVED');

        await admit(page, filling, copy(2));
        await vi.waitFor(() => expect(deliveredSeqs(page[filling])).toEqual([2]));
        await resume();
        expect(deliveredSeqs(page[holding]), 'the walk had read NEW before the row was written').toEqual([1]);
        await runPass(page);

        expect(deliveredSeqs(page[holding])).toEqual([1, 3]);
    });

    it.each(BOTH_DIRECTIONS)('is sent by the next pass: the %s lane\'s release answers the copy %s brought too', async (releasing, answered) => {
        const delivering = Promise.withResolvers<void>();
        const page = await createPage({
            lanes: { [releasing]: { gateDispatch: async (msg: ALMessage) => msg.ordering?.seq === 1 ? await delivering.promise : undefined } }
        });
        const held = session({ orderingKey: 'chat', seq: 2, priorSeq: 1, durability: 'local-inbox', receipted: true });
        await admit(page, releasing, held);
        await admit(page, answered, held);
        await admit(page, releasing, copy(1));
        await runPassBeside(page);
        await runPassBeside(page);
        expect(await runPassBeside(page), 'the lane remembers that it holds no row').toEqual([]);

        delivering.resolve();
        await vi.waitFor(() => expect(deliveredSeqs(page[releasing])).toEqual([1, 2]));
        await yieldToStorage();
        await runPass(page);

        expect(ackedMsgIds(page[answered])).toEqual(['chat-2']);
    });

    it.each(BOTH_DIRECTIONS)('moves the other lane\'s next look: a %s copy opens a gap, which %s looks at in its time', async (opening, looking) => {
        const page = await createEmptyPage();
        const wakes = vi.spyOn(page.engine, 'wakeAt');

        await admit(page, opening, copy(3));
        await yieldToStorage();
        wakes.mockClear();
        await runPass(page);

        const { conversations } = await page[looking].stores.admissionStore.listConversations(T0);
        const lookAtMs = computeALSessionLookAtMs(conversations[0]!.conversation, looking, T0);
        expect(lookAtMs).toBeGreaterThan(T0);
        expect(wakes.mock.calls.filter(([worker]) => worker === `al-inbound:${looking}`)).toEqual([[`al-inbound:${looking}`, lookAtMs]]);
    });
});

describe('another tab of the session', () => {
    it.each(BOTH_DIRECTIONS)('is heard by both lanes: a commit it announces for %s wrote a row of %s', async (announced, written) => {
        const ownership = createTestDurableWorkOwnership(true);
        const page = await createEmptyPage({ ownership });
        const message = copy(1);
        await commitUnannounced(page, written, message);
        expect(await runPass(page), 'nothing told the page of the row').toEqual([]);

        ownership.deliver({ workType: toALInboundWorkType(NAMESPACE, announced), rows: AL_WORK_UNDESCRIBED_COMMIT });
        await yieldToStorage();
        await runPass(page);

        expect(deliveredSeqs(page[written])).toEqual([1]);
    });

    it('leaves a row it still holds, which the tab that takes over reads on every pass and delivers as the lease ends', async () => {
        const gone = await createPage();
        await commitUnannounced(gone, 'ws', copy(1));
        await setRowStatus(gone, copy(1), EntityStatus.RESERVED);
        const ownership = createTestDurableWorkOwnership(false);
        // The gone tab's backend observes the reads of both.
        const page = { ...await createPage({ ownership, backend: gone.backend }), operations: gone.operations };
        expect(await runPass(page)).toEqual([]);

        ownership.take();
        await yieldToStorage();
        await settle(page);
        expect(countPages(await runPass(page)), 'only the lane that holds the row walks').toBe(WALK_PAGES);
        vi.setSystemTime(T0 + AL_INBOUND_WORK_LEASE_MS);
        await runPass(page);

        expect(deliveredSeqs(page.ws)).toEqual([1]);
    });

    it('is heard of by no one where it owns the work too: the lane walks on every pass', async () => {
        const page = await createPage({ ownership: OWNED_BESIDE_ANOTHER_TAB });
        await settle(page);

        expect(countPages(await runPass(page))).toBe(2 * WALK_PAGES);
        expect(countPages(await runPass(page))).toBe(2 * WALK_PAGES);
    });

    it('is ruled out once the lock is granted: the lane remembers from then on', async () => {
        let ownsAlone = false;
        const page = await createPage({ ownership: { ...ALWAYS_OWNED_AL_DURABLE_WORK, ownsAlone: () => ownsAlone } });
        await settle(page);
        expect(countPages(await runPass(page))).toBe(2 * WALK_PAGES);

        ownsAlone = true;
        await runPass(page);
        expect(await runPass(page)).toEqual([]);
    });
});

describe('a lane that is walked on every pass', () => {
    it('is the WS server\'s, whose store other processes write', async () => {
        const page = await createPage({ lanes: { ws: { orderingObserver: 'every-track' }, rtc: { orderingObserver: 'every-track' } } });
        await settle(page);

        expect(countPages(await runPass(page))).toBe(2 * WALK_PAGES);
        expect(countPages(await runPass(page))).toBe(2 * WALK_PAGES);
    });

    it.each<[string, LaneOptions]>([
        ['no consumer takes', { canDispatchMessage: () => false }],
        ['waits out its retry', { dispatchOutcome: 'retry' }]
    ])('is the one that holds a row %s', async (_row, ws) => {
        const page = await createPage({ lanes: { ws } });
        await admit(page, 'ws', copy(1));
        await settle(page);

        expect(countPages(await runPass(page))).toBe(WALK_PAGES);
        expect(countPages(await runPass(page))).toBe(WALK_PAGES);
    });
});

describe('a row written into the database that nobody announced', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: T0 });
    });

    it('is found by the next pass of an idle page', async () => {
        const page = await createStartedMemoryPage();
        await vi.advanceTimersByTimeAsync(6 * INBOX_OUTBOX_ENGINE_MAX_IDLE_MS);
        // An idle engine's one timer is its next pass: this one walks, and the row lands behind it.
        await vi.advanceTimersToNextTimerAsync();
        await commitUnannounced(page, 'ws', copy(1));

        await vi.advanceTimersToNextTimerAsync();
        await vi.advanceTimersByTimeAsync(0);

        expect(deliveredSeqs(page.ws)).toEqual([1]);
    });

    it('is found on a busy page once the remembered answer reaches its bound', async () => {
        const page = await createStartedMemoryPage();
        const walkedAtMs = recordWalks(page);
        await advanceBusy(page, 2 * AL_INBOUND_EMPTY_LANE_MEMORY_MS, () => walkedAtMs.length > 1);
        expect(walkedAtMs.length).toBeGreaterThan(1);

        await commitUnannounced(page, 'ws', copy(1));
        const foundAfterMs = await advanceBusy(page, 10_000, () => deliveredSeqs(page.ws).length > 0);

        expect(foundAfterMs).toBeLessThanOrEqual(AL_INBOUND_EMPTY_LANE_MEMORY_MS + FRAME_INTERVAL_MS);
    });

    it('is found within the longest idle gap, wherever the last frame of a page going idle fell', async () => {
        const page = await createStartedMemoryPage();
        const walkedAtMs = recordWalks(page);

        // Pauses of up to 6 s between frames, in steps of a prime that meet every phase of the backoff.
        for (let frame = 0; frame < 500; frame += 1) {
            page.engine.wake();
            await vi.advanceTimersByTimeAsync((frame * 1_913) % (2 * INBOX_OUTBOX_ENGINE_MAX_IDLE_MS));
        }

        const gapsMs = walkedAtMs.slice(1).map((atMs, index) => atMs - walkedAtMs[index]!);
        expect(Math.max(...gapsMs)).toBeLessThanOrEqual(
            INBOX_OUTBOX_ENGINE_MAX_IDLE_MS * (1 + INBOX_OUTBOX_ENGINE_SCHEDULE_JITTER_RATIO)
        );
    });
});

async function createPage(input: PageInput = {}): Promise<Page> {
    const operations: IndexedDbOperation[] = [];
    const engine = new InboxOutboxEngine();
    const { backend, stores } = createInboundTestBackendStores({
        namespace: NAMESPACE,
        storage: 'indexeddb',
        backend: input.backend,
        observer: {
            observe: (operation) => {
                operations.push(operation);
            }
        }
    });
    const createLane = (carrier: ALDeliveryCarrier) =>
        createInboundTestRuntime({
            ...input.lanes?.[carrier],
            carrier,
            stores,
            queueEngine: engine,
            effectWorkerId: `al-inbound:${carrier}`,
            durableWorkOwnership: input.ownership
        });
    const page = { ws: createLane('ws'), rtc: createLane('rtc'), engine, backend, operations };
    await page.ws.runtime.ready();
    await page.rtc.runtime.ready();
    return page;
}

/** A page whose lanes both remember that the store holds no row. */
async function createEmptyPage(input: PageInput = {}): Promise<Page> {
    const page = await createPage(input);
    await settle(page);
    expect(await runPass(page), 'both lanes remember that the store holds no row').toEqual([]);
    return page;
}

/** Its engine runs by itself, on fake time alone: a memory store takes no turn of the event loop. */
async function createStartedMemoryPage(): Promise<Page> {
    const page = await createPage({ backend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now) });
    page.engine.start();
    return page;
}

/** When each walk of the WS lane from now on read the head of NEW. */
function recordWalks(page: Page): readonly number[] {
    const walkedAtMs: number[] = [];
    const { workQueue } = page.ws.stores;
    const readWorkPage = workQueue.readWorkPage.bind(workQueue);
    vi.spyOn(workQueue, 'readWorkPage').mockImplementation(async (read) => {
        if (read.typeId === toALInboundWorkType(NAMESPACE, 'ws') && read.status === 'NEW') {
            walkedAtMs.push(Date.now());
        }
        return await readWorkPage(read);
    });
    return walkedAtMs;
}

/** Wakes the engine as a live frame's commit does, every `FRAME_INTERVAL_MS` until `settled` holds; answers the time it took. */
async function advanceBusy(page: Page, limitMs: number, settled: () => boolean): Promise<number> {
    const startedAtMs = Date.now();
    while (Date.now() - startedAtMs < limitMs && !settled()) {
        page.engine.wake();
        await vi.advanceTimersByTimeAsync(FRAME_INTERVAL_MS);
    }
    return Date.now() - startedAtMs;
}

/**
 * Starts the pass that walks once the remembered answers are too old, and holds `carrier`'s walk before it reads
 * `status`; answers what lets it read on, and ends the pass.
 */
async function holdWalkBefore(
    page: Page,
    carrier: ALDeliveryCarrier,
    status: typeof WALKED_STATUSES[number]
): Promise<() => Promise<void>> {
    const { workQueue } = page[carrier].stores;
    const readWorkPage = workQueue.readWorkPage.bind(workQueue);
    const reached = Promise.withResolvers<void>();
    const resumed = Promise.withResolvers<void>();
    const spy = vi.spyOn(workQueue, 'readWorkPage').mockImplementation(async (read) => {
        if (read.typeId === toALInboundWorkType(NAMESPACE, carrier) && read.status === status) {
            spy.mockRestore();
            reached.resolve();
            await resumed.promise;
        }
        return await readWorkPage(read);
    });
    vi.setSystemTime(Date.now() + AL_INBOUND_EMPTY_LANE_MEMORY_MS);
    const pass = page.engine.runOnce();
    await reached.promise;
    return async () => {
        resumed.resolve();
        await pass;
        await page.engine.stop();
        await yieldToStorage();
    };
}

/** One engine pass and the batches it started, with the IndexedDB operations of both. */
async function runPass(page: Page): Promise<readonly IndexedDbOperation[]> {
    const before = page.operations.length;
    await page.engine.runOnce();
    await page.engine.stop();
    return page.operations.slice(before);
}

/** One engine pass while a lane's batch still runs, which stopping the engine would wait for. */
async function runPassBeside(page: Page): Promise<readonly IndexedDbOperation[]> {
    const before = page.operations.length;
    await page.engine.runOnce();
    await yieldToStorage();
    return page.operations.slice(before);
}

/** Passes enough for what is due to run and for each lane that holds no row to have walked. */
async function settle(page: Page): Promise<void> {
    for (let pass = 0; pass < 4; pass += 1) {
        await runPass(page);
        await yieldToStorage();
    }
}

function countPages(operations: readonly IndexedDbOperation[]): number {
    return operations.filter((operation) => operation.kind === 'work-page').length;
}

function copy(seq: number): ALMessage {
    return session({ orderingKey: 'chat', seq, priorSeq: seq - 1, durability: 'local-inbox' });
}

async function admit(page: Page, carrier: ALDeliveryCarrier, msg: ALMessage): Promise<void> {
    await page[carrier].runtime.admitIncomingMessage(msg, SOURCES[carrier]);
}

/** The admission of `msg` over `carrier` by a tab that owns no work, whose announcement reaches this page only if the test delivers it. */
async function commitUnannounced(page: Page, carrier: ALDeliveryCarrier, msg: ALMessage): Promise<void> {
    const otherTab = createInboundTestRuntime({
        carrier,
        stores: createInboundTestBackendStores({
            namespace: NAMESPACE,
            storage: 'indexeddb',
            backend: page.backend,
            observer: { observe: () => {} }
        }).stores,
        effectWorkerId: `al-inbound:other-tab-${carrier}`,
        durableWorkOwnership: createTestDurableWorkOwnership(false)
    });
    expect((await otherTab.runtime.admitIncomingMessage(msg, SOURCES[carrier])).right).toEqual({ kind: 'admitted' });
}

async function setRowStatus(page: Page, msg: ALMessage, status: EntityStatus): Promise<void> {
    const { workQueue } = page.ws.stores;
    const row = (await workQueue.getItem(toALInboundWorkKey(NAMESPACE, toALInboundLocalDeliveryEffectId(msg))))!;
    const startTs = Temporal.Instant.fromEpochMilliseconds(Date.now());
    expect(await workQueue.replaceIfObserved(row, { ...row, status, dequeueAudit: { ...row.dequeueAudit, startTs, attempts: 1 } })).not.toBeNull();
}

function deliveredSeqs(lane: InboundTestRuntime): readonly (number | undefined)[] {
    return lane.deliveredMessages.map((msg) => msg.ordering?.seq);
}

function ackedMsgIds(lane: InboundTestRuntime): readonly string[] {
    return lane.controlSends.flat().map(parseALControlMessage)
        .flatMap((control) => control?.type === 'ack' ? [control.payload.ackedMsgId] : []);
}
