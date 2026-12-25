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
const CASES = LINKS.flatMap((links) => DURABILITIES.flatMap((durability) => KINDS.map((kind) => ({ ...links, durability, kind }))));

interface FrameInput {
    readonly kind: Kind;
    readonly durability: Durability;
    readonly name: string;
}

function createFrame({ kind, durability, name }: FrameInput): ALMessage {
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
            ttlMs: LIFETIME_MS,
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
        snapshot: createOriginSnapshot(SESSION_IDS, 4),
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
        // The retry of a `receiver` receipt plans a further copy to a closed channel while no channel at all is open.
        const isRetriedToAll = kind === 'receiver' && openPeerIds.length === 0;
        for (const sent of tree.a!.map((peerId) => readSentNames(page, peerId))) {
            expect(isRetriedToAll ? [...new Set(sent)] : sent).toEqual(['message']);
        }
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
