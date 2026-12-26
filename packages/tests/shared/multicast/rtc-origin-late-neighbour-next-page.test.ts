import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import '../../setup-browser-indexeddb.ts';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import {
    createCheckpointALOutboundRuntimeStores,
    createDefaultInMemoryALOutboundRuntimeStores,
    createVolatileALOutboundMemory
} from '@shared/alm/al-runtime-stores.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { GLOBAL_CHECKPOINT_TIMERS, TEST_CHECKPOINT_SETTINGS } from '../alm/checkpoint/al-checkpoint-test-support.ts';
import { createTestDurableWorkOwnership } from '../alm/session-outbound-test-runtime.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import {
    acknowledgeAtOrigin,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    signRoomNackPayload,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';

/**
 * A receipted message of a session whose next page goes on with it. The channel to the neighbour `b` is open
 * and the one to the neighbour `d` is closed, at first or for good.
 */

const TREE = { a: ['b', 'd'], b: ['a'], d: ['a'] };
const STEP_MS = 100;
/** Past the lease of the claims the first page held when it was gone, and every retry of the receipt. */
const RECEIPT_ENDED_MS = 20_000;
const CHECKPOINT_SAVED_MS = TEST_CHECKPOINT_SETTINGS.intervalMs + STEP_MS;

type HopReceipt = Extract<ALAckAlgo, 'hop' | 'subtree'>;
type Receipt = HopReceipt | 'receiver';
type StoredDurability = 'local-checkpoint' | 'local-outbox';

const ANSWER_STATUS = { hop: 'accepted', subtree: 'subtree-complete', receiver: 'delivered' } as const;

/** The rows a session keeps in the browser, which its pages open one after the other or at the same time. */
interface SessionStorage {
    readonly dbName: string;
    readonly backend: ReturnType<typeof createVolatileALOutboundMemory>['backend'];
}

interface SessionPage extends RtcOriginOverlayFixture {
    /** The page crashed: nothing it still starts reaches the storage. */
    crash(): void;
}

function createSessionStorage(): SessionStorage {
    const { backend } = createVolatileALOutboundMemory({ nowMs: Date.now, workNowMs: Date.now }, undefined);
    return { dbName: `late-neighbour-${crypto.randomUUID()}`, backend };
}

function openPage(
    { dbName, backend }: SessionStorage,
    ownership: ALDurableWorkOwnership,
    memberIds: readonly string[] = Object.keys(TREE)
): SessionPage {
    let isGone = false;
    const closeWithPage = <T extends object>(store: T): T =>
        new Proxy(store, {
            get: (target, property) => {
                if (isGone) {
                    throw new Error('The page is gone.');
                }
                return Reflect.get(target, property);
            }
        });
    const stores = createDefaultInMemoryALOutboundRuntimeStores({
        nowMs: Date.now,
        canonicalScope: 'browser-session:a',
        decodePrepared: decodeALOutboundTransportMessage,
        outboundBackend: backend
    });
    const page = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(memberIds, 4),
        nextHopPeerIds: TREE.a,
        nextHopsBySessionId: TREE,
        stores: { ...stores, admissionStore: closeWithPage(stores.admissionStore), workQueue: closeWithPage(stores.workQueue) },
        checkpointStores: createCheckpointALOutboundRuntimeStores({
            dbName,
            namespace: 'late-neighbour-checkpoint',
            decodePrepared: decodeALOutboundTransportMessage,
            ownership,
            ...TEST_CHECKPOINT_SETTINGS,
            timers: GLOBAL_CHECKPOINT_TIMERS,
            observer: {
                observe: (operation) => isGone && operation.kind === 'write' ? Promise.reject(new Error('The page is gone.')) : undefined
            }
        }),
        durableWorkOwnership: ownership
    });
    page.ready.peerIds = ['b'];
    // Runs before the fixture disposes of the page, whose last checkpoint is then a plain write.
    onTestFinished(() => {
        isGone = false;
    });
    return {
        ...page,
        crash: () => {
            isGone = true;
        }
    };
}

function createFrame(name: string, input: { readonly ack: Receipt; readonly durability: StoredDurability; }): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: name, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { name },
        options: {
            reliability: 'at-least-once',
            ack: input.ack === 'receiver' ? 'all-logical-recipients' : 'none',
            ttlMs: 60_000,
            qos: { durability: { algo: input.durability }, ...(input.ack === 'receiver' ? {} : { ack: { algo: input.ack } }) }
        }
    });
}

/** Lets the timers of `durationMs` run, and between them the work of the storage, which no fake timer drives. */
async function advance(durationMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += STEP_MS) {
        await vi.advanceTimersByTimeAsync(STEP_MS);
        await runStorage();
    }
}

async function runStorage(): Promise<void> {
    for (let turn = 0; turn < 4; turn += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        await vi.advanceTimersByTimeAsync(0);
    }
}

/** Joins work of a page that its storage answers. */
async function join<T>(work: Promise<T>): Promise<T> {
    let isSettled = false;
    const settled = work.finally(() => {
        isSettled = true;
    });
    while (!isSettled) {
        await runStorage();
    }
    return await settled;
}

async function answerAsNeighbour(page: RtcOriginOverlayFixture, message: ALMessage, ack: Receipt, peerId = 'b'): Promise<void> {
    await join(acknowledgeAtOrigin(page.manager, {
        msgId: message.id.msgId,
        fromPeerId: peerId,
        logicalRecipientPeerId: peerId,
        status: ANSWER_STATUS[ack],
        key: ROOM_PUBLICATION_CRYPTO
    }));
}

/** The open neighbour is not in sync with the room yet, and gets the message again later. */
async function reportNotInSync(page: RtcOriginOverlayFixture, message: ALMessage): Promise<void> {
    const ts = Date.now();
    const payload = await signRoomNackPayload(toTestALNackPayload({
        msgId: message.id.msgId,
        fromPeerId: 'b',
        toPeerId: 'a',
        originPeerId: 'a',
        reason: 'not-yet-in-sync',
        observedAtEpochMs: ts
    }));
    await join(page.manager.acceptControlMessage(
        newALNackControlMessage({ v: 4, msgId: 'not-in-sync', senderId: 'b', ts, traceId: 'not-in-sync' }, payload)
    ));
}

function readSentCount(page: RtcOriginOverlayFixture, peerId: string): number {
    return page.channels[peerId]!.sent.length;
}

function readReceiptEnds(page: RtcOriginOverlayFixture): readonly string[] {
    return page.settlements.flatMap((settled) =>
        settled.kind === 'receipt-exhausted' || settled.kind === 'acknowledgement' && settled.complete ? [settled.kind] : []
    );
}

function useStorageClock(): void {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });
}

describe.each(['hop', 'subtree'] as const)('a stored %s message the next page of its session goes on with', (ack) => {
    useStorageClock();

    it.each(['local-checkpoint', 'local-outbox'] as const)(
        'is not confirmed without the late neighbour, nor sent to the open one again, after a crash (%s)',
        async (durability) => {
            const storage = createSessionStorage();
            const before = openPage(storage, createTestDurableWorkOwnership(true));
            const message = createFrame('message', { ack, durability });
            await join(before.manager.enqueueLegIfAbsent(message, 'hold'));
            await advance(STEP_MS);
            await answerAsNeighbour(before, message, ack);
            await advance(CHECKPOINT_SAVED_MS);
            before.crash();
            const after = openPage(storage, createTestDurableWorkOwnership(true));
            await join(after.manager.watchResumedFallbacks(() => {}));
            await advance(RECEIPT_ENDED_MS);

            expect(readSentCount(before, 'b')).toBe(1);
            expect(readSentCount(after, 'b')).toBe(0);
            expect(readReceiptEnds(after)).toEqual(['receipt-exhausted']);
        }
    );

    it.each(['local-checkpoint', 'local-outbox'] as const)(
        'is not confirmed by the copy the open neighbour got again as it was not in sync before the crash (%s)',
        async (durability) => {
            const storage = createSessionStorage();
            const before = openPage(storage, createTestDurableWorkOwnership(true));
            const message = createFrame('message', { ack, durability });
            await join(before.manager.enqueueLegIfAbsent(message, 'hold'));
            await advance(CHECKPOINT_SAVED_MS);
            before.crash();
            const after = openPage(storage, createTestDurableWorkOwnership(true));
            await join(after.manager.watchResumedFallbacks(() => {}));
            await reportNotInSync(after, message);
            await advance(1_000);
            expect(readSentCount(after, 'b')).toBe(1);
            await answerAsNeighbour(after, message, ack);
            await advance(RECEIPT_ENDED_MS);

            expect(readSentCount(after, 'b')).toBe(1);
            expect(readReceiptEnds(after)).toEqual(['receipt-exhausted']);
        }
    );

    it.each(['local-checkpoint', 'local-outbox'] as const)(
        'is not confirmed without the answer of a neighbour whose waiting copy left just before the crash (%s)',
        async (durability) => {
            const storage = createSessionStorage();
            const before = openPage(storage, createTestDurableWorkOwnership(true));
            const message = createFrame('message', { ack, durability });
            await join(before.manager.enqueueLegIfAbsent(message, 'hold'));
            await advance(STEP_MS);
            before.ready.peerIds = ['b', 'd'];
            await advance(CHECKPOINT_SAVED_MS);
            expect(readSentCount(before, 'd')).toBe(1);
            before.crash();
            const after = openPage(storage, createTestDurableWorkOwnership(true));
            after.ready.peerIds = ['b', 'd'];
            await join(after.manager.watchResumedFallbacks(() => {}));
            await reportNotInSync(after, message);
            await advance(1_000);
            await answerAsNeighbour(after, message, ack);
            await advance(RECEIPT_ENDED_MS);

            expect(readReceiptEnds(after)).toEqual(['receipt-exhausted']);
        }
    );

    it('is not confirmed without the late neighbour by the page that admitted it and took its copies over from another', async () => {
        const storage = createSessionStorage();
        const runnerOwnership = createTestDurableWorkOwnership(true);
        const takeableOwnership = createTestDurableWorkOwnership(false);
        const runner = openPage(storage, runnerOwnership);
        await join(runner.manager.watchResumedFallbacks(() => {}));
        const admitter = openPage(storage, { ...takeableOwnership, announceCommit: (commit) => runnerOwnership.deliver(commit) });
        void admitter.manager.watchResumedFallbacks(() => {});
        await runStorage();
        const message = createFrame('message', { ack, durability: 'local-outbox' });
        await join(admitter.manager.enqueueLegIfAbsent(message, 'hold'));
        await advance(STEP_MS);
        await answerAsNeighbour(runner, message, ack);
        runner.crash();
        takeableOwnership.take();
        await advance(RECEIPT_ENDED_MS);

        expect(readSentCount(runner, 'b')).toBe(1);
        expect(readSentCount(admitter, 'b')).toBe(0);
        expect(readReceiptEnds(admitter)).toEqual(['receipt-exhausted']);
    });
});

/** The copies of each receipt's retries that `main` sends to `b` after the reload, per how late the page was held up. */
const RETRIED_COPIES = { hop: { 0: 0, 200: 0, 2_000: 0 }, subtree: { 0: 3, 200: 3, 2_000: 2 } } as const;

describe('a stored message a page that was held up sent late over channels that were open all the time', () => {
    useStorageClock();

    it.each(
        (['hop', 'subtree'] as const).flatMap((ack) =>
            (['local-checkpoint', 'local-outbox'] as const).flatMap((durability) =>
                ([0, 200, 2_000] as const).map((heldUpMs) => ({ ack, durability, heldUpMs }))
            )
        )
    )('is retried after a crash as if it had left at once ($ack, $durability, $heldUpMs ms)', async ({ ack, durability, heldUpMs }) => {
        const answered = await sendHeldUp({ ack, durability, heldUpMs, answering: ['b'] });
        const unanswered = await sendHeldUp({ ack, durability, heldUpMs, answering: [] });

        expect(answered.copies).toEqual({ b: RETRIED_COPIES[ack][heldUpMs], d: 0 });
        const isHopSentAtOnce = ack === 'hop' && heldUpMs === 0;
        expect(answered.ends).toEqual(isHopSentAtOnce ? ['acknowledgement'] : ['receipt-exhausted']);
        expect(unanswered.ends).toEqual(['receipt-exhausted']);
        expect(isHopSentAtOnce || Math.abs(answered.endedAtMs! - unanswered.endedAtMs!) < STEP_MS).toBe(true);
    });
});

interface HeldUpSend {
    readonly ack: HopReceipt;
    readonly durability: StoredDurability;
    readonly heldUpMs: number;
    readonly answering: readonly string[];
}

interface HeldUpEnd {
    /** The copies the next page sent. */
    readonly copies: Readonly<{ b: number; d: number; }>;
    readonly ends: readonly string[];
    readonly endedAtMs: number | undefined;
}

/** Sends a message whose copies leave `heldUpMs` after their planning, and goes on with it in the session's next page. */
async function sendHeldUp({ ack, durability, heldUpMs, answering }: HeldUpSend): Promise<HeldUpEnd> {
    const storage = createSessionStorage();
    const before = openPage(storage, createTestDurableWorkOwnership(true));
    before.ready.peerIds = ['b', 'd'];
    const message = createFrame('message', { ack, durability });
    const sentAtMs = Date.now();
    await before.manager.enqueueLegIfAbsent(message, 'hold');
    vi.setSystemTime(sentAtMs + heldUpMs);
    await advance(CHECKPOINT_SAVED_MS);
    expect([readSentCount(before, 'b'), readSentCount(before, 'd')]).toEqual([1, 1]);
    before.crash();
    const after = openPage(storage, createTestDurableWorkOwnership(true));
    after.ready.peerIds = ['b', 'd'];
    await join(after.manager.watchResumedFallbacks(() => {}));
    for (const peerId of answering) {
        await answerAsNeighbour(after, message, ack, peerId);
    }
    await advance(RECEIPT_ENDED_MS);
    const end = after.settlements.find((settled) => settled.kind === 'receipt-exhausted');
    return {
        copies: { b: readSentCount(after, 'b'), d: readSentCount(after, 'd') },
        ends: readReceiptEnds(after),
        endedAtMs: end && end.atMs - sentAtMs
    };
}

/** What the channels to `b` and `d` were at the planning of a message that waits because of what they became. */
const PLANNED_CHANNELS = [
    { planned: 'with both channels open, the one to d closed just after', openAtPlanning: ['b', 'd'], openAfter: ['b'] },
    { planned: 'with no channel open', openAtPlanning: [], openAfter: [] }
];

describe.each(PLANNED_CHANNELS)('a stored message planned $planned', ({ openAtPlanning, openAfter }) => {
    useStorageClock();

    it.each(
        (['hop', 'subtree', 'receiver'] as const).flatMap((ack) =>
            (['local-checkpoint', 'local-outbox'] as const).flatMap((durability) => [
                { ack, durability, answering: ['b'], end: 'receipt-exhausted' },
                { ack, durability, answering: ['b', 'd'], end: 'acknowledgement' }
            ])
        )
    )('ends $end after a crash once $answering answered ($ack, $durability)', async ({ ack, durability, answering, end }) => {
        const storage = createSessionStorage();
        const before = openPage(storage, createTestDurableWorkOwnership(true));
        before.ready.peerIds = openAtPlanning;
        const message = createFrame('message', { ack, durability });
        await before.manager.enqueueLegIfAbsent(message, 'hold');
        before.ready.peerIds = openAfter;
        await advance(STEP_MS);
        expect(readSentCount(before, 'd')).toBe(0);
        before.ready.peerIds = ['b', 'd'];
        await advance(CHECKPOINT_SAVED_MS);
        expect(readSentCount(before, 'd')).toBeGreaterThan(0);
        before.crash();
        const after = openPage(storage, createTestDurableWorkOwnership(true));
        await join(after.manager.watchResumedFallbacks(() => {}));
        for (const peerId of answering) {
            await answerAsNeighbour(after, message, ack, peerId);
        }
        after.ready.peerIds = ['b', 'd'];
        await advance(RECEIPT_ENDED_MS);

        expect(readReceiptEnds(after)).toEqual([end]);
    });
});

describe('a stored hop message whose copy found the channel closed for a moment', () => {
    useStorageClock();

    // The rule that tells the late copy in its row is the shortest wait over a closed channel: a shorter one fails here.
    it.each(['local-checkpoint', 'local-outbox'] as const)('is not confirmed after a crash without that neighbour (%s)', async (durability) => {
        const storage = createSessionStorage();
        const before = openPage(storage, createTestDurableWorkOwnership(true));
        before.ready.peerIds = ['b', 'd'];
        const message = createFrame('message', { ack: 'hop', durability });
        await before.manager.enqueueLegIfAbsent(message, 'hold');
        before.ready.peerIds = ['b'];
        await vi.advanceTimersByTimeAsync(1);
        before.ready.peerIds = ['b', 'd'];
        await advance(CHECKPOINT_SAVED_MS);
        expect(readSentCount(before, 'd')).toBe(1);
        before.crash();
        const after = openPage(storage, createTestDurableWorkOwnership(true));
        after.ready.peerIds = ['b', 'd'];
        await join(after.manager.watchResumedFallbacks(() => {}));
        await answerAsNeighbour(after, message, 'hop');
        await advance(RECEIPT_ENDED_MS);

        expect(readReceiptEnds(after)).toEqual(['receipt-exhausted']);
    });
});

describe.each(['hop', 'subtree', 'receiver'] as const)('a stored %s message of a page without an open link', (ack) => {
    useStorageClock();

    it.each(['local-checkpoint', 'local-outbox'] as const)(
        'still waits on the page a reload opens, and leaves once when the links open after 15 s (%s)',
        async (durability) => {
            const storage = createSessionStorage();
            const before = openPage(storage, createTestDurableWorkOwnership(true));
            before.ready.peerIds = [];
            const message = createFrame('message', { ack, durability });
            await join(before.manager.enqueueLegIfAbsent(message, 'hold'));
            await advance(5_000);
            await join(before.manager.dispose());
            const after = openPage(storage, createTestDurableWorkOwnership(true));
            after.ready.peerIds = [];
            await join(after.manager.watchResumedFallbacks(() => {}));
            await advance(10_000);
            const endsWhileClosed = [...readReceiptEnds(before), ...readReceiptEnds(after)];
            after.ready.peerIds = ['b', 'd'];
            await advance(500);
            await answerAsNeighbour(after, message, ack);
            await answerAsNeighbour(after, message, ack, 'd');
            await advance(STEP_MS);

            expect(endsWhileClosed).toEqual([]);
            expect([readSentCount(after, 'b'), readSentCount(after, 'd')]).toEqual([1, 1]);
            expect(readReceiptEnds(after)).toEqual(['acknowledgement']);
        }
    );
});

describe('a stored message sent while no link is open and the layout has no place for one member', () => {
    useStorageClock();

    it.each(
        (['local-checkpoint', 'local-outbox'] as const).flatMap((durability) => (['hop', 'subtree', 'receiver'] as const).map((ack) => ({ durability, ack })))
    )(
        'leaves once a link opens, and a receiver receipt still owes that member: $durability $ack',
        async ({ durability, ack }) => {
            const page = openPage(createSessionStorage(), createTestDurableWorkOwnership(true), [...Object.keys(TREE), 'c']);
            page.ready.peerIds = [];
            const message = createFrame('message', { ack, durability });
            await join(page.manager.enqueueLegIfAbsent(message, 'hold'));
            await advance(2_000);
            page.ready.peerIds = ['b', 'd'];
            await advance(500);
            const sentCounts = ['b', 'd'].map((peerId) => readSentCount(page, peerId));
            await answerAsNeighbour(page, message, ack, 'b');
            await answerAsNeighbour(page, message, ack, 'd');
            await advance(RECEIPT_ENDED_MS);

            expect(sentCounts).toEqual([1, 1]);
            expect(readReceiptEnds(page)).toEqual([ack === 'receiver' ? 'receipt-exhausted' : 'acknowledgement']);
        }
    );
});
