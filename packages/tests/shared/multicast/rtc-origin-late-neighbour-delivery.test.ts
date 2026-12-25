import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import {
    createDefaultInMemoryALOutboundRuntimeStores,
    createVolatileALOutboundMemory,
    createVolatileALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { AL_FALLBACK_NOT_READY_ATTEMPTS } from '@shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage, type ALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RtcCarrierGapAdmission } from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';
import { RTC_LATE_CHILD_MAX_COPIES } from '@shared/multicast/dispatch-plan/rtc-late-child-copies.ts';

import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeInto,
    exchangeOver,
    toAcceptedLayout,
    toPromotedLayout,
    type LayoutMesh,
    type SessionNextHops
} from './rtc-layout-mesh-fixture.ts';
import {
    acknowledgeAtOrigin,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    toOriginSnapshotAfterLeave,
    useFakeClock,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';

/**
 * This page `a` sends its own messages while the channel to its neighbour `b` is open and the one to its neighbour `d`
 * is still opening. `c` is reached through `b` alone, and `e` through `d` alone.
 */

const TREE: SessionNextHops = { a: ['b', 'd'], b: ['a', 'c'], c: ['b'], d: ['a', 'e'], e: ['d'] };
/** The layout before `d` moved below this page: `b` served it. */
const D_BELOW_B: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd'], c: ['b'], d: ['b', 'e'], e: ['d'] };
/** Only `d` serves `c`, and in the next layout `c` serves `d`. */
const C_AND_E_BELOW_D: SessionNextHops = { a: ['b', 'd'], b: ['a'], c: ['d'], d: ['a', 'c', 'e'], e: ['d'] };
const D_AND_E_BELOW_C: SessionNextHops = { a: ['b', 'c'], b: ['a'], c: ['a', 'd'], d: ['c', 'e'], e: ['d'] };
const SESSION_IDS = Object.keys(TREE);
const COPY_BUDGET = 400;
/** The open neighbour's copy leaves within this time. */
const PROMPT_MS = 100;
const SETTLE_MS = 3_000;
/** Past the overlap a replaced layout is still served for. */
const OVERLAP_ENDED_MS = 16_000;
/** Past the end of every receipt's retries. */
const RECEIPT_ENDED_MS = 12_000;
/** Past the lease of the claims a page held when it was gone, with time for the next page's runs over a closed channel. */
const CLAIMS_RELEASED_MS = 20_000;
/** Past the longest wait of a stored copy between two of its runs over a closed channel. */
const RETRIES_ENDED_MS = 12_000;
/** Past three holds of a copy to a closed channel. */
const HANDED_OVER_MS = 12_500;
const CARRIER_GAPS: readonly RtcCarrierGapAdmission[] = ['hold', 'hand-over'];

interface FrameInput {
    readonly name: string;
    readonly stream: 'live' | 'plain';
    readonly ack: Extract<ALAckAlgo, 'none' | 'hop' | 'subtree' | 'receiver'>;
    readonly durability: 'volatile' | 'local-outbox';
    readonly ttlMs: number;
}

const PLAIN_FRAME: Omit<FrameInput, 'name'> = { stream: 'plain', ack: 'none', durability: 'volatile', ttlMs: 30_000 };

function createFrame(input: FrameInput): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: input.name, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { name: input.name },
        options: {
            reliability: input.ack === 'none' ? 'best-effort' : 'at-least-once',
            ack: input.ack === 'receiver' ? 'all-logical-recipients' : 'none',
            ttlMs: input.ttlMs,
            qos: {
                durability: { algo: input.durability },
                ...(input.ack === 'hop' || input.ack === 'subtree' ? { ack: { algo: input.ack } } : {}),
                ...(input.stream === 'live'
                    ? { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'pose' } } }
                    : {})
            }
        }
    });
}

/** The whole room, with the channel between this page and `d` closed at both ends. */
function createRoom(initialTree: SessionNextHops): LayoutMesh {
    return createLayoutMesh({
        snapshot: createOriginSnapshot(SESSION_IDS, 4),
        initialTree,
        sessionIds: SESSION_IDS,
        openEdgePeerIds: (sessionId) => sessionId === 'a' ? ['b'] : readOtherNeighbours(initialTree, sessionId),
        openingEdgePeerIds: (sessionId) => sessionId === 'd' ? ['a'] : [],
        copyBudget: COPY_BUDGET
    });
}

function readOtherNeighbours(tree: SessionNextHops, sessionId: string): readonly string[] {
    return tree[sessionId]!.filter((peerId) => sessionId !== 'd' || peerId !== 'a');
}

/** The channel between this page and `d` opens at both ends. */
async function openLateChannel(room: LayoutMesh): Promise<LayoutMesh> {
    room.origin.ready.peerIds = ['b', 'd'];
    await room.peers.get('d')!.openEdge('a');
    return { ...room, edges: new Map([...room.edges, ['a', room.origin.ready.peerIds]]) };
}

/** This page alone, with its neighbours of `TREE` and only the named channels open. */
function createPage(
    readyPeerIds: readonly string[],
    stores?: ALOutboundRuntimeStores<ALOutboundTransportMessage>,
    onSettlement?: (settlement: ALDeliverySettlement) => void
): RtcOriginOverlayFixture {
    const page = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(SESSION_IDS, 4),
        nextHopPeerIds: TREE.a!,
        nextHopsBySessionId: TREE,
        stores,
        onSettlement
    });
    page.ready.peerIds = readyPeerIds;
    return page;
}

interface PageStorage {
    readonly openedByFirstPage: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly openedByNextPage: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
    /** The first page is gone: nothing it still starts reaches the storage. */
    endFirstPage(): void;
}

/** One session's stored rows, as a page and the page its reload opens read them. */
function createPageStorage(): PageStorage {
    const { backend } = createVolatileALOutboundMemory({ nowMs: Date.now, workNowMs: Date.now }, undefined);
    const openStores = () =>
        createDefaultInMemoryALOutboundRuntimeStores({
            nowMs: Date.now,
            canonicalScope: 'browser-session:a',
            decodePrepared: decodeALOutboundTransportMessage,
            outboundBackend: backend
        });
    const stores = openStores();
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
    return {
        openedByFirstPage: {
            ...stores,
            admissionStore: closeWithPage(stores.admissionStore),
            workQueue: closeWithPage(stores.workQueue)
        },
        openedByNextPage: openStores(),
        endFirstPage: () => {
            isGone = true;
        }
    };
}

function readSentNames(page: RtcOriginOverlayFixture, peerId: string): readonly string[] {
    return page.channels[peerId]!.sent.map((message) => message.route.resourceId);
}

function readDeliveredNames(room: LayoutMesh, peerId: string): readonly string[] {
    return room.peers.get(peerId)!.delivered.map((message) => message.route.resourceId);
}

/** The peers a complete receipt of the message confirms; undefined while no receipt of it is complete. */
function readConfirmedPeerIds(page: RtcOriginOverlayFixture, message: ALMessage): readonly string[] | undefined {
    const complete = page.settlements.find((settled) => settled.kind === 'acknowledgement' && settled.msgId === message.id.msgId && settled.complete);
    return complete?.kind === 'acknowledgement' ? [...complete.confirmedRecipientPeerIds].sort() : undefined;
}

/** The open neighbour answers the copies it got past the first `confirmedCount`; returns how many it has answered. */
async function confirmCopies(
    page: RtcOriginOverlayFixture,
    { status, confirmedCount }: Readonly<{ status: 'accepted' | 'subtree-complete'; confirmedCount: number; }>
): Promise<number> {
    const { sent } = page.channels.b!;
    for (const copy of sent.slice(confirmedCount)) {
        await acknowledgeAtOrigin(page.manager, {
            msgId: copy.id.msgId,
            fromPeerId: 'b',
            logicalRecipientPeerId: 'b',
            status,
            key: ROOM_PUBLICATION_CRYPTO
        });
    }
    return sent.length;
}

const MESSAGE_ENDS: ReadonlySet<ALDeliverySettlement['kind']> = new Set(['receipt-exhausted', 'expired', 'superseded', 'cancelled']);

/** How the message ended at this page: a complete receipt, or the end its settlement states. */
function readEnds(page: RtcOriginOverlayFixture, message: ALMessage): readonly string[] {
    return page.settlements
        .filter((settled) => settled.msgId === message.id.msgId)
        .flatMap((settled) => {
            if (settled.kind === 'acknowledgement') {
                return settled.complete ? ['confirmed'] : [];
            }
            return MESSAGE_ENDS.has(settled.kind) ? [settled.kind] : [];
        });
}

describe.each(CARRIER_GAPS)('a page\'s own send while the channel to one neighbour is still opening (%s leg)', (carrierGap) => {
    useFakeClock();

    it('gives the neighbour and the page behind it the last live value, although nothing newer follows', async () => {
        const closed = createRoom(D_BELOW_B);
        await closed.origin.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, stream: 'live', name: 'before' }), carrierGap);
        await exchangeOver(closed, 1_000);
        for (const sessionId of SESSION_IDS) {
            acceptMeshLayout(closed, sessionId, toPromotedLayout(TREE));
        }
        await exchangeOver(closed, OVERLAP_ENDED_MS);
        for (const name of ['older', 'last']) {
            await closed.origin.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, stream: 'live', name }), carrierGap);
        }
        await exchangeOver(closed, 2_500);
        const room = await openLateChannel(closed);
        await exchangeOver(room, SETTLE_MS);

        expect(readSentNames(room.origin, 'd')).toEqual(['last']);
        expect(readDeliveredNames(room, 'd')).toEqual(['before', 'last']);
        expect(readDeliveredNames(room, 'e')).toEqual(['before', 'last']);
    });

    it.each(['volatile', 'local-outbox'] as const)(
        'gives the neighbour every %s message without a receipt once, in the order sent',
        async (durability) => {
            const page = createPage(['b']);
            const names = Array.from({ length: 5 }, (_, index) => `message-${index}`);
            for (const name of names) {
                await page.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, durability, name }), carrierGap);
                await vi.advanceTimersByTimeAsync(170);
            }
            page.ready.peerIds = ['b', 'd'];
            await vi.advanceTimersByTimeAsync(SETTLE_MS);

            expect(readSentNames(page, 'd')).toEqual(names);
            expect(readSentNames(page, 'b')).toEqual(names);
        }
    );

    it('gives the neighbour the messages sent as its channel opens after those that waited for it', async () => {
        const page = createPage(['b']);
        const names = Array.from({ length: 12 }, (_, index) => `message-${index}`);
        for (const name of names.slice(0, 6)) {
            await page.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, name }), carrierGap);
        }
        await vi.advanceTimersByTimeAsync(1_000);
        page.ready.peerIds = ['b', 'd'];
        for (const name of names.slice(6)) {
            await page.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, name }), carrierGap);
            await vi.advanceTimersByTimeAsync(20);
        }
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(readSentNames(page, 'd')).toEqual(names);
    });

    it('sends the open neighbour its copy at once, while an earlier message waits for the late one', async () => {
        const page = createPage(['b']);
        for (const name of ['first', 'second']) {
            await page.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, name }), carrierGap);
            await vi.advanceTimersByTimeAsync(PROMPT_MS);
            expect(readSentNames(page, 'b').at(-1)).toBe(name);
        }
    });

    // The first message sent once one channel is open waits for the late neighbour; the earlier ones answer not ready.
    it.each([200, 1_500, 4_000])('gives a neighbour that opens %s ms later the stored messages sent while no channel was open first', async (lateMs) => {
        const page = createPage([]);
        const earlier = ['earlier-0', 'earlier-1', 'earlier-2'];
        for (const name of earlier) {
            await page.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, durability: 'local-outbox', name }), 'hold');
        }
        await vi.advanceTimersByTimeAsync(1_000);
        page.ready.peerIds = ['b'];
        await vi.advanceTimersByTimeAsync(300);
        await page.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, durability: 'local-outbox', name: 'later' }), carrierGap);
        await vi.advanceTimersByTimeAsync(lateMs);
        page.ready.peerIds = ['b', 'd'];
        await vi.advanceTimersByTimeAsync(RETRIES_ENDED_MS);

        expect(readSentNames(page, 'b')).toEqual([...earlier, 'later']);
        expect(readSentNames(page, 'd')).toEqual([...earlier, 'later']);
    });

    // The first receipt window ends at 2 s: an opening before it, one just before it, and one after it.
    it.each(
        [
            { ack: 'hop', openMs: 1_000 },
            { ack: 'hop', openMs: 1_950 },
            { ack: 'hop', openMs: 3_000 },
            { ack: 'subtree', openMs: 1_000 },
            { ack: 'subtree', openMs: 1_950 },
            { ack: 'subtree', openMs: 3_000 }
        ] as const
    )('confirms a $ack receipt only with the neighbour whose channel opened after $openMs ms', async ({ ack, openMs }) => {
        const closed = createRoom(TREE);
        const message = createFrame({ ...PLAIN_FRAME, ack, name: 'message' });
        await closed.origin.manager.enqueueLegIfAbsent(message, carrierGap);
        await exchangeInto(closed, { totalMs: openMs, stepMs: 50, carried: [] });
        const confirmedWhileClosed = readConfirmedPeerIds(closed.origin, message);
        const room = await openLateChannel(closed);
        await exchangeOver(room, RECEIPT_ENDED_MS);

        expect(confirmedWhileClosed).toBeUndefined();
        expect(readDeliveredNames(room, 'd')).toEqual(['message']);
        expect(readDeliveredNames(room, 'e')).toEqual(['message']);
        expect(readConfirmedPeerIds(room.origin, message)).toEqual(['b', 'd']);
    });

    it.each(
        [
            { ack: 'none', end: 'expired' },
            { ack: 'hop', end: 'receipt-exhausted' },
            { ack: 'subtree', end: 'receipt-exhausted' },
            { ack: 'receiver', end: 'receipt-exhausted' }
        ] as const
    )('states a message with receipt "$ack" as $end when the channel never opens', async ({ ack, end }) => {
        const room = createRoom(TREE);
        const message = createFrame({ ...PLAIN_FRAME, ack, ttlMs: RECEIPT_ENDED_MS - 1_000, name: 'message' });
        await room.origin.manager.enqueueLegIfAbsent(message, carrierGap);
        await exchangeOver(room, RECEIPT_ENDED_MS);

        expect(readDeliveredNames(room, 'c')).toEqual(['message']);
        expect(readDeliveredNames(room, 'd')).toEqual([]);
        expect(readEnds(room.origin, message)).toEqual([end]);
    });

    it.each([
        { departure: 'left the room', depart: (page: RtcOriginOverlayFixture, room: GroupSnapshot) => acceptLeave(page, room) },
        { departure: 'moved below another page', depart: (page: RtcOriginOverlayFixture, room: GroupSnapshot) => acceptLayoutAway(page, room) }
    ])('gives a neighbour that $departure before its channel opened nothing', async ({ depart }) => {
        const page = createPage(['b']);
        for (const [stream, name] of [['plain', 'plain'], ['live', 'live']] as const) {
            await page.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, stream, name }), carrierGap);
        }
        await vi.advanceTimersByTimeAsync(PROMPT_MS);
        depart(page, createOriginSnapshot(SESSION_IDS, 4));
        await vi.advanceTimersByTimeAsync(OVERLAP_ENDED_MS);
        page.ready.peerIds = ['b', 'd'];
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(readSentNames(page, 'd')).toEqual([]);
        expect(readSentNames(page, 'b')).toEqual(['plain', 'live']);
    });

    it('gives the neighbour a stored message when the page reloads while its channel is still closed', async () => {
        const storage = createPageStorage();
        const before = createPage(['b'], storage.openedByFirstPage);
        const names = ['message-0', 'message-1'];
        for (const name of names) {
            await before.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, durability: 'local-outbox', name }), carrierGap);
        }
        await vi.advanceTimersByTimeAsync(1_000);
        storage.endFirstPage();
        const after = createPage(['b'], storage.openedByNextPage);
        await after.manager.watchResumedFallbacks(() => {});
        await vi.advanceTimersByTimeAsync(CLAIMS_RELEASED_MS);
        after.ready.peerIds = ['b', 'd'];
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(readSentNames(before, 'b')).toEqual(names);
        expect(readSentNames(after, 'b')).toEqual([]);
        expect(readSentNames(after, 'd')).toEqual(names);
    });

    it('gives the neighbour a stored message when the page is disposed and opened again while its channel is still closed', async () => {
        const storage = createPageStorage();
        const before = createPage(['b'], storage.openedByFirstPage);
        const names = ['message-0', 'message-1'];
        for (const name of names) {
            await before.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, durability: 'local-outbox', name }), carrierGap);
        }
        await vi.advanceTimersByTimeAsync(1_000);
        await before.manager.dispose();
        const after = createPage(['b'], storage.openedByNextPage);
        await after.manager.watchResumedFallbacks(() => {});
        await vi.advanceTimersByTimeAsync(PROMPT_MS);
        after.ready.peerIds = ['b', 'd'];
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(readSentNames(before, 'b')).toEqual(names);
        expect(readSentNames(after, 'b')).toEqual([]);
        expect(readSentNames(after, 'd')).toEqual(names);
    });

    // The next page plans the receipt's retry before it runs the waiting copy, whose claim the lost page still holds.
    it.each(
        [
            { ack: 'hop', status: 'accepted' },
            { ack: 'subtree', status: 'subtree-complete' }
        ] as const
    )('never confirms a stored $ack message without the neighbour when the page is lost while its channel is still closed', async ({ ack, status }) => {
        const storage = createPageStorage();
        const before = createPage(['b'], storage.openedByFirstPage);
        const message = createFrame({ ...PLAIN_FRAME, ack, durability: 'local-outbox', ttlMs: 60_000, name: 'message' });
        await before.manager.enqueueLegIfAbsent(message, carrierGap);
        await vi.advanceTimersByTimeAsync(PROMPT_MS);
        await confirmCopies(before, { status, confirmedCount: 0 });
        await vi.advanceTimersByTimeAsync(1_000);
        storage.endFirstPage();
        const after = createPage(['b'], storage.openedByNextPage);
        await after.manager.watchResumedFallbacks(() => {});
        for (let elapsedMs = 0, confirmedCount = 0; elapsedMs < CLAIMS_RELEASED_MS; elapsedMs += PROMPT_MS) {
            await vi.advanceTimersByTimeAsync(PROMPT_MS);
            confirmedCount = await confirmCopies(after, { status, confirmedCount });
        }

        expect(readSentNames(after, 'b')).toEqual([]);
        expect(readEnds(after, message)).toEqual(['receipt-exhausted']);
    });

    // The neighbour's places are all taken by streams without a receipt; the open neighbour confirms the last message.
    it.each(['hop', 'subtree'] as const)(
        'gives a page the next layout puts below this one a %s message that a late neighbour was to pass on',
        async (ack) => {
            const room = createLayoutMesh({
                snapshot: createOriginSnapshot(SESSION_IDS, 4),
                initialTree: C_AND_E_BELOW_D,
                sessionIds: SESSION_IDS,
                openEdgePeerIds: (sessionId) => sessionId === 'a' ? ['b', 'c'] : D_AND_E_BELOW_C[sessionId]!,
                openingEdgePeerIds: (sessionId) => sessionId === 'd' ? ['a'] : [],
                copyBudget: COPY_BUDGET
            });
            const message = createFrame({ ...PLAIN_FRAME, ack, name: 'message' });
            await room.origin.manager.enqueueLegIfAbsent(message, carrierGap);
            await exchangeInto(room, { totalMs: PROMPT_MS, stepMs: PROMPT_MS, carried: [] });
            for (const sessionId of SESSION_IDS) {
                acceptMeshLayout(room, sessionId, toPromotedLayout(D_AND_E_BELOW_C));
            }
            await exchangeOver(room, RECEIPT_ENDED_MS);

            expect(readSentNames(room.origin, 'c')).toEqual(['message']);
            expect(readDeliveredNames(room, 'c')).toEqual(['message']);
        }
    );

    it.each(['hop', 'subtree'] as const)('never confirms a %s receipt without the neighbour a message past the bound left out', async (ack) => {
        const room = createRoom(TREE);
        for (let index = 0; index < RTC_LATE_CHILD_MAX_COPIES; index += 1) {
            await room.origin.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, name: `kept-${index}` }), carrierGap);
            await vi.advanceTimersByTimeAsync(50);
        }
        // Only the last message travels: the others are there to take the places.
        room.carriedCounts.set('a>b', room.origin.channels.b!.sent.length);
        const last = createFrame({ ...PLAIN_FRAME, ack, name: 'left-out' });
        await room.origin.manager.enqueueLegIfAbsent(last, carrierGap);
        await exchangeOver(room, RECEIPT_ENDED_MS);

        expect(room.origin.diagnostics).toContainEqual(
            expect.objectContaining({ kind: 'late-child-left-out', msgId: last.id.msgId, childPeerId: 'd' })
        );
        expect(readDeliveredNames(room, 'c')).toContain('left-out');
        expect(readEnds(room.origin, last)).toEqual(['receipt-exhausted']);
    });

    it('answers a receiver receipt\'s retry at once when every channel closed while a copy waits', async () => {
        const room = createRoom(TREE);
        const message = createFrame({ ...PLAIN_FRAME, ack: 'receiver', name: 'message' });
        await room.origin.manager.enqueueLegIfAbsent(message, carrierGap);
        await exchangeOver(room, 1_000);
        room.origin.ready.peerIds = [];
        await vi.advanceTimersByTimeAsync(2_000);

        const notReady = room.origin.settlements.filter((settled) =>
            settled.kind === 'attempt-settled' && settled.msgId === message.id.msgId && settled.outcome === 'not-ready'
        );
        expect(notReady.length).toBeGreaterThanOrEqual(AL_FALLBACK_NOT_READY_ATTEMPTS);
    });

    // The browser hands a message over once three runs of a copy answered not ready, which is between two of its holds.
    it('holds up no later message to the neighbour once a message that waited for it was handed over', async () => {
        let notReadyCount = 0;
        const page: RtcOriginOverlayFixture = createPage(['b'], undefined, (settled) => {
            if (settled.kind === 'attempt-settled' && settled.outcome === 'not-ready' && ++notReadyCount === AL_FALLBACK_NOT_READY_ATTEMPTS) {
                void page.manager.handOver(settled.msgId);
            }
        });
        await page.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, name: 'handed-over' }), carrierGap);
        await vi.advanceTimersByTimeAsync(HANDED_OVER_MS);
        page.ready.peerIds = ['b', 'd'];
        await page.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, name: 'later' }), carrierGap);
        await vi.advanceTimersByTimeAsync(PROMPT_MS);

        expect(notReadyCount).toBe(AL_FALLBACK_NOT_READY_ATTEMPTS);
        expect(readSentNames(page, 'd')).toEqual(['later']);
    });

    it.each(['volatile', 'local-outbox'] as const)(
        'never confirms a %s hop message sent while no channel was open without the neighbour that stays closed',
        async (durability) => {
            const clocks = { nowMs: Date.now, workNowMs: Date.now };
            const options = { ...clocks, canonicalScope: 'browser-session:a', decodePrepared: decodeALOutboundTransportMessage };
            const page = createRtcOriginOverlayFixture({
                snapshot: createOriginSnapshot(SESSION_IDS, 4),
                nextHopPeerIds: TREE.a!,
                nextHopsBySessionId: TREE,
                volatileStores: createVolatileALOutboundRuntimeStores(options, createVolatileALOutboundMemory(clocks, undefined))
            });
            page.ready.peerIds = [];
            const message = createFrame({ ...PLAIN_FRAME, ack: 'hop', durability, name: 'message' });
            await page.manager.enqueueLegIfAbsent(message, 'hold');
            await vi.advanceTimersByTimeAsync(500);
            page.ready.peerIds = ['b'];
            for (let elapsedMs = 0, confirmedCount = 0; elapsedMs < RECEIPT_ENDED_MS; elapsedMs += PROMPT_MS) {
                await vi.advanceTimersByTimeAsync(PROMPT_MS);
                confirmedCount = await confirmCopies(page, { status: 'accepted', confirmedCount });
            }

            expect(readSentNames(page, 'b')).toEqual(['message']);
            expect(readEnds(page, message)).toEqual(['receipt-exhausted']);
        }
    );

    it('answers no route at once when no channel is open, and keeps no copy for a later opening', async () => {
        const page = createPage([]);
        const admitted = await page.manager.enqueueLegIfAbsent(createFrame({ ...PLAIN_FRAME, name: 'message' }), carrierGap);
        await vi.advanceTimersByTimeAsync(1_000);
        page.ready.peerIds = ['b', 'd'];
        await vi.advanceTimersByTimeAsync(SETTLE_MS);

        expect(admitted.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect([...readSentNames(page, 'b'), ...readSentNames(page, 'd')]).toEqual([]);
    });
});

function acceptLeave(page: RtcOriginOverlayFixture, room: GroupSnapshot): void {
    page.groups.accept('room', toOriginSnapshotAfterLeave(room, 'd'));
}

function acceptLayoutAway(page: RtcOriginOverlayFixture, room: GroupSnapshot): void {
    const { snapshot, overlay } = toAcceptedLayout(room, toPromotedLayout(D_BELOW_B), 'a');
    page.groups.accept('room', snapshot);
    page.acceptOverlay(overlay);
}
