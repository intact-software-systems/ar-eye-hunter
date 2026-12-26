import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    createDefaultInMemoryALOutboundRuntimeStores,
    createVolatileALOutboundMemory,
    createVolatileALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { RTC_LATE_CHILD_MAX_COPIES } from '@shared/multicast/dispatch-plan/rtc-late-child-copies.ts';

import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import { toAcceptedLayout, toPromotedLayout, type SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    acknowledgeAtOrigin,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    useFakeClock,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';

/**
 * This page `a` sends its own messages while the channel of no neighbour in its layout is open. `g` is a member it had
 * for a neighbour in an earlier layout, over a channel that may be open still.
 */
const SOLE_NEIGHBOUR: SessionNextHops = { a: ['d'], b: ['d'], d: ['a', 'b', 'g'], g: ['d'] };
const TWO_NEIGHBOURS: SessionNextHops = { a: ['b', 'd'], b: ['a'], d: ['a', 'g'], g: ['d'] };
const SESSION_IDS = Object.keys(SOLE_NEIGHBOUR);
const LIFETIME_MS = 5_000;
const LONG_LIFETIME_MS = 30_000;
const OPENED_AFTER_MS = 2_500;
/** A copy leaves within this time of the opening of its channel. */
const PROMPT_MS = 200;
/** Past the end of every receipt's retries, and of the message's life. */
const ENDED_MS = 20_000;

type Kind = 'none' | 'live' | 'hop' | 'subtree' | 'receiver';
type Durability = 'volatile' | 'local-outbox';

const KINDS: readonly Kind[] = ['none', 'live', 'hop', 'subtree', 'receiver'];
const DURABILITIES: readonly Durability[] = ['volatile', 'local-outbox'];
const LINKS = [
    { links: 'its only neighbour\'s link closed and an old layout\'s link open', tree: SOLE_NEIGHBOUR, openPeerIds: ['g'] },
    { links: 'its only neighbour\'s link closed and no other', tree: SOLE_NEIGHBOUR, openPeerIds: [] },
    { links: 'both neighbours\' links closed and an old layout\'s link open', tree: TWO_NEIGHBOURS, openPeerIds: ['g'] },
    { links: 'both neighbours\' links closed and no other', tree: TWO_NEIGHBOURS, openPeerIds: [] }
];
const RECEIPTED_CASES = LINKS.flatMap((links) =>
    DURABILITIES.flatMap((durability) => (['hop', 'subtree', 'receiver'] as const).map((kind) => ({ ...links, durability, kind })))
);
const CASES = LINKS.flatMap((links) => DURABILITIES.flatMap((durability) => KINDS.map((kind) => ({ ...links, durability, kind }))));

interface FrameInput {
    readonly kind: Kind;
    readonly durability: Durability;
    readonly name: string;
    readonly ttlMs?: number;
}

function createFrame({ kind, durability, name, ttlMs = LIFETIME_MS }: FrameInput): ALMessage {
    const isReceipted = kind === 'hop' || kind === 'subtree' || kind === 'receiver';
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: name, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { name },
        options: {
            reliability: isReceipted ? 'at-least-once' : 'best-effort',
            ack: kind === 'receiver' ? 'all-logical-recipients' : 'none',
            ttlMs,
            qos: {
                durability: { algo: durability },
                ...(kind === 'hop' || kind === 'subtree' ? { ack: { algo: kind } } : {}),
                ...(kind === 'live' ? { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'pose' } } } : {})
            }
        }
    });
}

function createPage(tree: SessionNextHops, openPeerIds: readonly string[], quotaNow?: () => number): RtcOriginOverlayFixture {
    const clocks = { nowMs: Date.now, workNowMs: Date.now };
    const options = { canonicalScope: 'browser-session:a', decodePrepared: decodeALOutboundTransportMessage } as const;
    const page = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot([...new Set([...SESSION_IDS, ...Object.keys(tree)])], 4),
        nextHopPeerIds: tree.a!,
        nextHopsBySessionId: tree,
        quotaNow,
        stores: createDefaultInMemoryALOutboundRuntimeStores({ ...options, nowMs: Date.now }),
        volatileStores: createVolatileALOutboundRuntimeStores(
            { ...options, ...clocks },
            createVolatileALOutboundMemory(clocks, undefined)
        )
    });
    page.ready.peerIds = openPeerIds;
    return page;
}

function readSentNames(page: RtcOriginOverlayFixture, peerId: string): readonly string[] {
    return page.channels[peerId]!.sent.map((message) => message.route.resourceId);
}

function readEnds(page: RtcOriginOverlayFixture, message: ALMessage): readonly string[] {
    return page.settlements.flatMap((settled) => {
        if (settled.msgId !== message.id.msgId) {
            return [];
        }
        return settled.kind === 'acknowledgement' && settled.complete
            ? ['confirmed']
            : settled.kind === 'receipt-exhausted' || settled.kind === 'expired'
            ? [settled.kind]
            : [];
    });
}

function acceptLayoutWithDBelowB(page: RtcOriginOverlayFixture): void {
    const moved: SessionNextHops = { a: ['b'], b: ['a', 'd'], d: ['b', 'g'], g: ['d'] };
    const layout = toAcceptedLayout(page.groups.read('room')!, toPromotedLayout(moved), 'a');
    page.groups.accept('room', layout.snapshot);
    page.acceptOverlay(layout.overlay);
}

/** The room replaced `a`-`b` by `a`-`d` just now; no link of `a` is open. */
function createPageAfterLayoutChange(): RtcOriginOverlayFixture {
    const page = createPage({ a: ['b'], b: ['a', 'd'], d: ['b', 'g'], g: ['d'] }, []);
    const layout = toAcceptedLayout(page.groups.read('room')!, toPromotedLayout(SOLE_NEIGHBOUR), 'a');
    page.groups.accept('room', layout.snapshot);
    page.acceptOverlay(layout.overlay);
    return page;
}

interface NeighbourAnswer {
    readonly page: RtcOriginOverlayFixture;
    readonly message: ALMessage;
    readonly kind: 'hop' | 'subtree' | 'receiver';
    readonly peerIds: readonly string[];
}

async function acceptAnswers({ page, message, kind, peerIds }: NeighbourAnswer): Promise<void> {
    for (const peerId of peerIds) {
        await acknowledgeAtOrigin(page.manager, {
            msgId: message.id.msgId,
            fromPeerId: peerId,
            logicalRecipientPeerId: peerId,
            status: ({ hop: 'accepted', subtree: 'subtree-complete', receiver: 'delivered' } as const)[kind],
            key: ROOM_PUBLICATION_CRYPTO
        });
    }
}

describe('a receipted send over RTC alone while no neighbour\'s link is open', () => {
    useFakeClock();

    // The deadlines of a receipt run every 2,000 ms, so its copies leave there at the same moment.
    it.each(RECEIPTED_CASES.flatMap((frame) => [2_000, 4_000, 9_000, 12_000, 15_000, 25_000].map((openedAfterMs) => ({ ...frame, openedAfterMs }))))(
        'leaves once and is confirmed when the links open after $openedAfterMs ms: $links $durability $kind',
        async ({ tree, openPeerIds, durability, kind, openedAfterMs }) => {
            const page = createPage(tree, openPeerIds);
            const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
            await page.manager.enqueueLegIfAbsent(message, 'hold');
            await vi.advanceTimersByTimeAsync(openedAfterMs - 1);
            const endsWhileClosed = readEnds(page, message);
            page.ready.peerIds = [...openPeerIds, ...tree.a!];
            await vi.advanceTimersByTimeAsync(PROMPT_MS);
            const sent = tree.a!.map((peerId) => readSentNames(page, peerId));
            await acceptAnswers({ page, message, kind, peerIds: kind === 'receiver' ? SESSION_IDS.filter((id) => id !== 'a') : tree.a! });
            await vi.advanceTimersByTimeAsync(PROMPT_MS);

            expect(endsWhileClosed).toEqual([]);
            expect(sent).toEqual(tree.a!.map(() => ['message']));
            expect(readEnds(page, message)).toEqual(['confirmed']);
        }
    );

    it.each(RECEIPTED_CASES)(
        'starts its receipt when the first copy leaves, and is not confirmed without the neighbours: $links $durability $kind',
        async ({ tree, openPeerIds, durability, kind }) => {
            const page = createPage(tree, openPeerIds);
            const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
            await page.manager.enqueueLegIfAbsent(message, 'hold');
            await vi.advanceTimersByTimeAsync(12_000);
            page.ready.peerIds = [...openPeerIds, tree.a![0]!];
            await vi.advanceTimersByTimeAsync(PROMPT_MS);
            // With two neighbours the first one answers, and the link of the other never opens.
            await acceptAnswers({ page, message, kind, peerIds: tree.a!.slice(1, 2).map(() => tree.a![0]!) });
            await vi.advanceTimersByTimeAsync(5_000);
            const endsWithinReceipt = readEnds(page, message);
            await vi.advanceTimersByTimeAsync(5_000);

            expect(endsWithinReceipt).toEqual([]);
            expect(readEnds(page, message)).toEqual(['receipt-exhausted']);
        }
    );

    it.each(RECEIPTED_CASES)(
        'waits until it expires if no link opens: $links $durability $kind',
        async ({ tree, openPeerIds, durability, kind }) => {
            const page = createPage(tree, openPeerIds);
            const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
            await page.manager.enqueueLegIfAbsent(message, 'hold');
            await vi.advanceTimersByTimeAsync(LONG_LIFETIME_MS - 1_000);
            const endsBefore = readEnds(page, message);
            await vi.advanceTimersByTimeAsync(ENDED_MS);

            expect(endsBefore).toEqual([]);
            expect(new Set(readEnds(page, message))).toEqual(new Set(['expired']));
            expect(tree.a!.flatMap((peerId) => readSentNames(page, peerId))).toEqual([]);
        }
    );

    it.each(DURABILITIES.flatMap((durability) => (['hop', 'subtree', 'receiver'] as const).map((kind) => ({ durability, kind }))))(
        'goes on over a layout that replaced the one all copies waited in, and is confirmed over it: $durability $kind',
        async ({ durability, kind }) => {
            const page = createPage(SOLE_NEIGHBOUR, []);
            const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
            await page.manager.enqueueLegIfAbsent(message, 'hold');
            await vi.advanceTimersByTimeAsync(5_000);
            acceptLayoutWithDBelowB(page);
            await vi.advanceTimersByTimeAsync(4_000);
            page.ready.peerIds = ['b'];
            await vi.advanceTimersByTimeAsync(2_000);
            await acceptAnswers({ page, message, kind, peerIds: kind === 'receiver' ? ['b', 'd', 'g'] : ['b', 'd'] });
            await vi.advanceTimersByTimeAsync(LONG_LIFETIME_MS);

            expect(new Set(readSentNames(page, 'b'))).toEqual(new Set(['message']));
            expect(readSentNames(page, 'd')).toEqual([]);
            expect(readEnds(page, message)).toEqual(['confirmed']);
        }
    );

    it.each(DURABILITIES)('confirms a %s hop message by the neighbour alone that serves the other in the new layout', async (durability) => {
        const page = createPage(SOLE_NEIGHBOUR, []);
        const message = createFrame({ kind: 'hop', durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(5_000);
        acceptLayoutWithDBelowB(page);
        page.ready.peerIds = ['b'];
        await vi.advanceTimersByTimeAsync(2_000);
        await acceptAnswers({ page, message, kind: 'hop', peerIds: ['b'] });
        await vi.advanceTimersByTimeAsync(ENDED_MS);

        expect(readSentNames(page, 'b')).toEqual(['message']);
        expect(readEnds(page, message)).toEqual(['confirmed']);
    });

    it.each(DURABILITIES)('does not confirm a %s hop message by a neighbour that got it before it had to serve the other', async (durability) => {
        const page = createPage(TWO_NEIGHBOURS, []);
        const message = createFrame({ kind: 'hop', durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(1_000);
        page.ready.peerIds = ['b'];
        await vi.advanceTimersByTimeAsync(PROMPT_MS);
        await acceptAnswers({ page, message, kind: 'hop', peerIds: ['b'] });
        acceptLayoutWithDBelowB(page);
        await vi.advanceTimersByTimeAsync(ENDED_MS);

        expect(readSentNames(page, 'b')).toEqual(['message']);
        expect(readEnds(page, message)).toEqual(['receipt-exhausted']);
    });
});

describe('a page\'s own send over RTC alone while no neighbour\'s link is open', () => {
    useFakeClock();

    it.each(CASES)('waits with $links, and leaves once it opens: $durability $kind', async ({ tree, openPeerIds, durability, kind }) => {
        const page = createPage(tree, openPeerIds);
        const message = createFrame({ kind, durability, name: 'message' });
        const admitted = await page.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(OPENED_AFTER_MS);
        page.ready.peerIds = [...openPeerIds, ...tree.a!];
        await vi.advanceTimersByTimeAsync(PROMPT_MS);

        expect(admitted.verdict.kind).toBe('admitted');
        expect(admitted.hopAcceptance).toEqual({ acceptedPeerIds: [], refusedPeerIds: tree.a });
        expect(tree.a!.map((peerId) => readSentNames(page, peerId))).toEqual(tree.a!.map(() => ['message']));
        expect(readSentNames(page, 'g')).toEqual([]);
    });

    it.each(CASES)('is not confirmed with $links if none ever opens: $durability $kind', async ({ tree, openPeerIds, durability, kind }) => {
        const page = createPage(tree, openPeerIds);
        const message = createFrame({ kind, durability, name: 'message' });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(ENDED_MS);

        expect(new Set(readEnds(page, message))).toEqual(new Set(['expired']));
        expect(tree.a!.flatMap((peerId) => readSentNames(page, peerId))).toEqual([]);
    });

    it.each(DURABILITIES)('never confirms a %s hop message by one neighbour that opened while the other stays closed', async (durability) => {
        const page = createPage(TWO_NEIGHBOURS, ['g']);
        const message = createFrame({ kind: 'hop', durability, name: 'message' });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        page.ready.peerIds = ['g', 'b'];
        await vi.advanceTimersByTimeAsync(PROMPT_MS);
        await acknowledgeAtOrigin(page.manager, {
            msgId: message.id.msgId,
            fromPeerId: 'b',
            logicalRecipientPeerId: 'b',
            status: 'accepted',
            key: ROOM_PUBLICATION_CRYPTO
        });
        await vi.advanceTimersByTimeAsync(ENDED_MS);

        expect(readSentNames(page, 'b')).toEqual(['message']);
        expect(readEnds(page, message)).not.toContain('confirmed');
    });

    it.each(LINKS)('gives the neighbour every plain message in order and the newest live one, with $links', async ({ tree, openPeerIds }) => {
        const page = createPage(tree, openPeerIds);
        for (const name of ['1', '2', '3']) {
            await page.manager.enqueueLegIfAbsent(createFrame({ kind: 'none', durability: 'volatile', name }), 'hold');
            await page.manager.enqueueLegIfAbsent(createFrame({ kind: 'live', durability: 'volatile', name: `live-${name}` }), 'hold');
            await vi.advanceTimersByTimeAsync(PROMPT_MS);
        }
        page.ready.peerIds = [...openPeerIds, ...tree.a!];
        await vi.advanceTimersByTimeAsync(PROMPT_MS);

        const sent = readSentNames(page, 'd');
        expect(sent.filter((name) => !name.startsWith('live'))).toEqual(['1', '2', '3']);
        expect(sent.filter((name) => name.startsWith('live'))).toEqual(['live-3']);
    });

    it.each([['g'], []])(
        'sends a stored message a member of which has no place in the layout yet over the layout that places it, with [%s] open',
        async (...openPeerIds) => {
            const page = createPage({ a: ['d'], d: ['a', 'g'], g: ['d'] }, openPeerIds.filter((peerId) => peerId !== undefined));
            await page.manager.enqueueLegIfAbsent(createFrame({ kind: 'none', durability: 'local-outbox', name: 'message' }), 'hold');
            await vi.advanceTimersByTimeAsync(PROMPT_MS);
            const placed: SessionNextHops = { a: ['b'], b: ['a', 'd'], d: ['b', 'g'], g: ['d'] };
            const layout = toAcceptedLayout(page.groups.read('room')!, toPromotedLayout(placed), 'a');
            page.groups.accept('room', layout.snapshot);
            page.acceptOverlay(layout.overlay);
            page.ready.peerIds = ['b'];
            await vi.advanceTimersByTimeAsync(PROMPT_MS);

            expect(readSentNames(page, 'b')).toEqual(['message']);
        }
    );

    it.each(LINKS)('has no route at once for the server\'s leg to take over, with $links', async ({ tree, openPeerIds }) => {
        for (const kind of KINDS) {
            const page = createPage(tree, openPeerIds);
            const admitted = await page.manager.enqueueLegIfAbsent(createFrame({ kind, durability: 'volatile', name: 'message' }), 'hand-over');
            page.ready.peerIds = [...openPeerIds, ...tree.a!];
            await vi.advanceTimersByTimeAsync(ENDED_MS);

            expect(admitted.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
            expect(readSentNames(page, 'd')).toEqual([]);
        }
    });

    it.each(LINKS)('has no route when the last link closes between the check and the plan, with $links', async ({ tree, openPeerIds }) => {
        for (const kind of ['none', 'live'] as const) {
            const page = createPage(tree, [...openPeerIds, 'd']);
            const admitting = page.manager.enqueueLegIfAbsent(createFrame({ kind, durability: 'volatile', name: 'message' }), 'hand-over');
            page.ready.peerIds = openPeerIds;
            const admitted = await admitting;
            page.ready.peerIds = [...openPeerIds, ...tree.a!];
            await vi.advanceTimersByTimeAsync(ENDED_MS);

            expect(admitted.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
            expect(readSentNames(page, 'd')).toEqual([]);
        }
    });

    it.each([{ gapMs: 0, openPeerIds: [] }, { gapMs: 1_000, openPeerIds: [] }, { gapMs: 0, openPeerIds: ['d'] }, { gapMs: 1_000, openPeerIds: ['d'] }])(
        'sends stored messages in their order when the first ones waited for a member the layout had no place for: $gapMs ms, $openPeerIds',
        async ({ gapMs, openPeerIds }) => {
            const page = createPage({ a: ['d'], b: ['d'], d: ['a', 'b'] }, openPeerIds);
            const send = async (name: string) =>
                await page.manager.enqueueLegIfAbsent(createFrame({ kind: 'none', durability: 'local-outbox', name, ttlMs: LONG_LIFETIME_MS }), 'hold');
            await send('1');
            await send('2');
            await vi.advanceTimersByTimeAsync(3_010);
            const layout = toAcceptedLayout(page.groups.read('room')!, toPromotedLayout(SOLE_NEIGHBOUR), 'a');
            page.groups.accept('room', layout.snapshot);
            page.acceptOverlay(layout.overlay);
            await vi.advanceTimersByTimeAsync(gapMs);
            await send('3');
            await send('4');
            await vi.advanceTimersByTimeAsync(2_000);
            page.ready.peerIds = ['d'];
            await vi.advanceTimersByTimeAsync(PROMPT_MS);

            expect(readSentNames(page, 'd')).toEqual(['1', '2', '3', '4']);
        }
    );

    it.each([['g'], []])('has no route in a layout that gives the page no neighbour, with [%s] open', async (...openPeerIds) => {
        const alone: SessionNextHops = { a: [], b: ['d'], d: ['b', 'g'], g: ['d'] };
        for (const kind of KINDS) {
            const admitted = await createPage(alone, openPeerIds.filter((peerId) => peerId !== undefined))
                .manager.enqueueLegIfAbsent(createFrame({ kind, durability: 'volatile', name: 'message' }), 'hold');

            expect(admitted.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        }
    });

    it('has no route without an accepted layout', async () => {
        const page = createPage(SOLE_NEIGHBOUR, ['g']);
        page.overlays.delete('room');
        const admitted = await page.manager.enqueueLegIfAbsent(createFrame({ kind: 'none', durability: 'volatile', name: 'message' }), 'hold');

        expect(admitted.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
    });

    it.each(
        RECEIPTED_CASES.filter(({ openPeerIds }) => openPeerIds.length === 0).map(({ kind, ...frame }) => ({ ...frame, kind: kind as Kind })).concat(
            LINKS.filter(({ openPeerIds }) => openPeerIds.length === 0).map((links) => ({ ...links, durability: 'local-outbox', kind: 'none' }))
        )
    )('keeps a stored or receipted message past the bound too, with $links: $durability $kind', async ({ tree, openPeerIds, durability, kind }) => {
        const sentCount = RTC_LATE_CHILD_MAX_COPIES + 12;
        let quotaNowMs = Date.now();
        const page = createPage(tree, openPeerIds, () => quotaNowMs += 1_000);
        const verdicts = new Set<string>();
        for (let count = 0; count < sentCount; count += 1) {
            const { verdict } = await page.manager.enqueueLegIfAbsent(
                createFrame({ kind, durability, name: `${count}`, ttlMs: 60_000 }),
                'hold'
            );
            verdicts.add(verdict.kind);
            await vi.advanceTimersByTimeAsync(20);
        }
        await vi.advanceTimersByTimeAsync(9_000);
        page.ready.peerIds = [...tree.a!];
        await vi.advanceTimersByTimeAsync(500);

        expect([...verdicts]).toEqual(['admitted']);
        for (const peerId of tree.a!) {
            expect(readSentNames(page, peerId)).toEqual(Array.from({ length: sentCount }, (_, index) => `${index}`));
        }
        expect(page.diagnostics.filter(({ kind: event }) => event === 'late-child-left-out')).toEqual([]);
    }, 30_000);

    it.each(LINKS)('has no route for a message past the bound of the copies kept, with $links', async ({ tree, openPeerIds }) => {
        let quotaNowMs = Date.now();
        const page = createPage(tree, openPeerIds, () => quotaNowMs += 1_000);
        let admitted = 0;
        for (let count = 0; count <= RTC_LATE_CHILD_MAX_COPIES; count += 1) {
            const { verdict } = await page.manager.enqueueLegIfAbsent(createFrame({ kind: 'none', durability: 'volatile', name: `${count}` }), 'hold');
            admitted += verdict.kind === 'admitted' ? 1 : 0;
            await vi.advanceTimersByTimeAsync(20);
        }
        const last = await page.manager.enqueueLegIfAbsent(createFrame({ kind: 'none', durability: 'volatile', name: 'last' }), 'hold');

        expect(admitted).toBe(RTC_LATE_CHILD_MAX_COPIES);
        expect(last.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
    });
});

const RECEIPTED_KINDS = DURABILITIES.flatMap((durability) => (['hop', 'subtree', 'receiver'] as const).map((kind) => ({ durability, kind })));
const KEPT_KINDS: readonly { readonly durability: Durability; readonly kind: Exclude<Kind, 'live'>; }[] = [
    { durability: 'local-outbox', kind: 'none' },
    ...RECEIPTED_KINDS
];

describe('a send just after a layout change, with no link open', () => {
    useFakeClock();

    it.each(KEPT_KINDS)('reaches the room through the replaced neighbour, whose link opens first: $durability $kind', async ({ durability, kind }) => {
        const page = createPageAfterLayoutChange();
        await vi.advanceTimersByTimeAsync(1_000);
        const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(3_000);
        page.ready.peerIds = ['b'];
        await vi.advanceTimersByTimeAsync(PROMPT_MS);

        expect(readSentNames(page, 'b')).toEqual(['message']);
        if (kind !== 'none') {
            await acceptAnswers({ page, message, kind, peerIds: kind === 'receiver' ? ['b', 'd', 'g'] : ['b'] });
        }
        await vi.advanceTimersByTimeAsync(LONG_LIFETIME_MS);
        expect(readSentNames(page, 'b')).toEqual(['message']);
        expect(readEnds(page, message)).toEqual([kind === 'none' ? 'expired' : kind === 'receiver' ? 'confirmed' : 'receipt-exhausted']);
    });

    it.each(RECEIPTED_KINDS)('is confirmed once the new neighbour answered too: $durability $kind', async ({ durability, kind }) => {
        const page = createPageAfterLayoutChange();
        await vi.advanceTimersByTimeAsync(1_000);
        const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(3_000);
        page.ready.peerIds = ['b'];
        await vi.advanceTimersByTimeAsync(PROMPT_MS);
        if (kind !== 'receiver') {
            await acceptAnswers({ page, message, kind, peerIds: ['b'] });
        }
        await vi.advanceTimersByTimeAsync(1_000);
        page.ready.peerIds = ['b', 'd'];
        await vi.advanceTimersByTimeAsync(PROMPT_MS);
        await acceptAnswers({ page, message, kind, peerIds: kind === 'receiver' ? ['b', 'd', 'g'] : ['d'] });
        await vi.advanceTimersByTimeAsync(LONG_LIFETIME_MS);

        expect(readSentNames(page, 'b')).toEqual(['message']);
        expect(readSentNames(page, 'd')).toEqual(['message']);
        expect(readEnds(page, message)).toEqual(['confirmed']);
    });

    it.each(KEPT_KINDS)('waits for the new neighbour alone past the first half of the overlap: $durability $kind', async ({ durability, kind }) => {
        const page = createPageAfterLayoutChange();
        await vi.advanceTimersByTimeAsync(9_000);
        const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(3_000);
        page.ready.peerIds = ['b'];
        await vi.advanceTimersByTimeAsync(LONG_LIFETIME_MS);

        expect(readSentNames(page, 'b')).toEqual([]);
        expect(readEnds(page, message)).toEqual(['expired']);
    });

    it.each(['none', 'live'] as const)('waits for the new neighbour alone without a receipt or storage: %s', async (kind) => {
        const page = createPageAfterLayoutChange();
        await vi.advanceTimersByTimeAsync(1_000);
        const message = createFrame({ kind, durability: 'volatile', name: 'message', ttlMs: LONG_LIFETIME_MS });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        page.ready.peerIds = ['b'];
        await vi.advanceTimersByTimeAsync(3_000);
        page.ready.peerIds = ['b', 'd'];
        await vi.advanceTimersByTimeAsync(PROMPT_MS);

        expect(readSentNames(page, 'b')).toEqual([]);
        expect(readSentNames(page, 'd')).toEqual(['message']);
    });

    it.each(RECEIPTED_KINDS)(
        'starts its receipt when the copy to the replaced neighbour leaves after 12 s: $durability $kind',
        async ({ durability, kind }) => {
            const page = createPageAfterLayoutChange();
            await vi.advanceTimersByTimeAsync(1_000);
            const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
            await page.manager.enqueueLegIfAbsent(message, 'hold');
            await vi.advanceTimersByTimeAsync(12_000);
            page.ready.peerIds = ['b'];
            await vi.advanceTimersByTimeAsync(7_500);
            expect(readEnds(page, message)).toEqual([]);
            await vi.advanceTimersByTimeAsync(1_000);

            expect(new Set(readSentNames(page, 'b'))).toEqual(new Set(['message']));
            expect(readEnds(page, message)).toEqual(['receipt-exhausted']);
        }
    );

    it.each(RECEIPTED_KINDS)('waits until it expires while neither link opens: $durability $kind', async ({ durability, kind }) => {
        const page = createPageAfterLayoutChange();
        await vi.advanceTimersByTimeAsync(1_000);
        const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(LONG_LIFETIME_MS - 1_000);
        expect(readEnds(page, message)).toEqual([]);
        await vi.advanceTimersByTimeAsync(2_000);

        expect(new Set(readEnds(page, message))).toEqual(new Set(['expired']));
    });

    it.each(RECEIPTED_KINDS)('goes on over a layout that replaced this one while it waited: $durability $kind', async ({ durability, kind }) => {
        const page = createPageAfterLayoutChange();
        await vi.advanceTimersByTimeAsync(1_000);
        const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(4_000);
        const movedBack = { tree: { a: ['b'], b: ['a', 'd'], d: ['b', 'g'], g: ['d'] }, version: 3 };
        const layout = toAcceptedLayout(page.groups.read('room')!, movedBack, 'a');
        page.groups.accept('room', layout.snapshot);
        page.acceptOverlay(layout.overlay);
        await vi.advanceTimersByTimeAsync(6_000);
        page.ready.peerIds = ['b'];
        await vi.advanceTimersByTimeAsync(2_000);
        await acceptAnswers({ page, message, kind, peerIds: kind === 'receiver' ? ['b', 'd', 'g'] : ['b', 'd'] });
        await vi.advanceTimersByTimeAsync(LONG_LIFETIME_MS);

        expect(new Set(readSentNames(page, 'b'))).toEqual(new Set(['message']));
        expect(readEnds(page, message)).toEqual(['confirmed']);
    });
});

const HOP_RECEIPT_CASES = [[], ['g']].flatMap((openPeerIds) =>
    DURABILITIES.flatMap((durability) => (['hop', 'subtree'] as const).map((kind) => ({ openPeerIds, durability, kind })))
);

describe('a send whose only neighbour a new layout replaces by an open and a closed one while it waits', () => {
    useFakeClock();

    async function sendAndReplaceNeighbour({ openPeerIds, durability, kind }: typeof HOP_RECEIPT_CASES[number]) {
        const page = createPage({ a: ['b'], b: ['a', 'd'], d: ['b', 'g'], g: ['d', 'u'], u: ['g'] }, openPeerIds);
        const message = createFrame({ kind, durability, name: 'message', ttlMs: LONG_LIFETIME_MS });
        await page.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(3_000);
        const tree: SessionNextHops = { a: ['d', 'u'], b: ['d'], d: ['a', 'b', 'g'], g: ['d'], u: ['a'] };
        const layout = toAcceptedLayout(page.groups.read('room')!, toPromotedLayout(tree), 'a');
        page.groups.accept('room', layout.snapshot);
        page.acceptOverlay(layout.overlay);
        page.ready.peerIds = [...openPeerIds, 'd'];
        await vi.advanceTimersByTimeAsync(1_500);
        return { page, message };
    }

    it.each(HOP_RECEIPT_CASES)('is not confirmed without the closed one: $openPeerIds $durability $kind', async (sent) => {
        const { page, message } = await sendAndReplaceNeighbour(sent);
        await acceptAnswers({ page, message, kind: sent.kind, peerIds: ['d'] });
        await vi.advanceTimersByTimeAsync(LONG_LIFETIME_MS);

        expect(new Set(readSentNames(page, 'd'))).toEqual(new Set(['message']));
        expect(readSentNames(page, 'u')).toEqual([]);
        expect(readEnds(page, message)).toEqual(['receipt-exhausted']);
    });

    it.each(HOP_RECEIPT_CASES)('reaches the closed one if it opens before the next retry: $openPeerIds $durability $kind', async (sent) => {
        const { page, message } = await sendAndReplaceNeighbour(sent);
        page.ready.peerIds = [...sent.openPeerIds, 'd', 'u'];
        await vi.advanceTimersByTimeAsync(LONG_LIFETIME_MS);

        expect(new Set(readSentNames(page, 'u'))).toEqual(new Set(['message']));
        expect(readEnds(page, message)).toEqual(['receipt-exhausted']);
    });

    it.each(HOP_RECEIPT_CASES.filter(({ kind }) => kind === 'hop'))(
        'sends the closed one its copy once it opens, and nothing again to the one that confirmed: $openPeerIds $durability',
        async (sent) => {
            const { page, message } = await sendAndReplaceNeighbour(sent);
            await acceptAnswers({ page, message, kind: 'hop', peerIds: ['d'] });
            page.ready.peerIds = [...sent.openPeerIds, 'd', 'u'];
            await vi.advanceTimersByTimeAsync(3_000);
            const endsBeforeAnswer = readEnds(page, message);
            await acceptAnswers({ page, message, kind: 'hop', peerIds: ['u'] });
            await vi.advanceTimersByTimeAsync(LONG_LIFETIME_MS);

            expect(endsBeforeAnswer).toEqual([]);
            expect(readSentNames(page, 'd')).toEqual(['message']);
            expect(readSentNames(page, 'u')).toEqual(['message']);
            expect(readEnds(page, message)).toEqual(['confirmed']);
        }
    );
});
