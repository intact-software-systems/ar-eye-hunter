import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';

import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import {
    acknowledgeAtOrigin,
    createOriginOverlay,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    toOriginFrozenTargets,
    useFakeClock,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';
import { signPublication } from './rtc-publication-proof-fixtures.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

/**
 * A page whose device clock is not the server's, which every message's deadline is stated in. The channel to its
 * neighbour `d` opens late; the one to its neighbour `c` is open.
 */

const OWN_TREE = { a: ['c', 'd'], c: ['a'], d: ['a'] };
const RELAY_TREE = { a: ['b'], b: ['a', 'c', 'd'], c: ['b'], d: ['b'] };
/** Shorter than the larger difference of the clocks and longer than the smaller one. */
const LIFETIME_MS = 60_000;
const PROMPT_MS = 100;
/** Past the end of every receipt's retries. */
const RECEIPT_ENDED_MS = 12_000;

function createFrame(name: string, ack: Extract<ALAckAlgo, 'none' | 'hop' | 'subtree' | 'receiver'>): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: name, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { name },
        options: {
            reliability: ack === 'none' ? 'best-effort' : 'at-least-once',
            ack: ack === 'receiver' ? 'all-logical-recipients' : 'none',
            ttlMs: LIFETIME_MS,
            qos: { durability: { algo: 'volatile' }, ...(ack === 'hop' || ack === 'subtree' ? { ack: { algo: ack } } : {}) }
        }
    });
}

/** A frame the relay's parent `a` hands it: frozen to the other sessions and signed. */
async function createRelayedFrame(name: string): Promise<ALMessage> {
    const frame = createFrame(name, 'none');
    return await signPublication(ROOM_PUBLICATION_CRYPTO, {
        ...frame,
        targets: { ...toOriginFrozenTargets(['b', 'c', 'd'], 4), groupRef: ORIGIN_ROOM },
        constraints: { ...frame.constraints, expiresAtMs: frame.id.ts + LIFETIME_MS }
    });
}

function readNames(messages: readonly ALMessage[]): readonly string[] {
    return messages.map((message) => message.route.resourceId);
}

function readReceiptEnds(page: RtcOriginOverlayFixture): readonly string[] {
    return page.settlements.flatMap((settled) =>
        settled.kind === 'receipt-exhausted' || settled.kind === 'acknowledgement' && settled.complete ? [settled.kind] : []
    );
}

function openPage(deviceAheadMs: number): RtcOriginOverlayFixture {
    return createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(Object.keys(OWN_TREE), 4),
        nextHopPeerIds: OWN_TREE.a,
        nextHopsBySessionId: OWN_TREE,
        deviceAheadMs
    });
}

/** The relay `b`, whose channel to `d` is still opening. */
function createRelay(deviceAheadMs: number): RtcRelayOverlayFixture {
    return createRtcRelayOverlayFixture({
        selfPeerId: 'b',
        snapshot: createOriginSnapshot(Object.keys(RELAY_TREE), 4),
        neighbourPeerIds: RELAY_TREE.b,
        openingPeerIds: ['d'],
        initialOverlay: createOriginOverlay(RELAY_TREE.b, RELAY_TREE),
        deviceAheadMs
    });
}

describe.each([-120_000, 40_000, 120_000])('a page whose device clock is %i ms ahead of the server\'s', (deviceAheadMs) => {
    useFakeClock();

    it.each(['none', 'hop', 'receiver'] as const)('gives a late neighbour its own %s messages in order once the channel opens', async (ack) => {
        const page = openPage(deviceAheadMs);
        page.ready.peerIds = ['c'];
        const names = ['first', 'second', 'third'];
        for (const name of names) {
            await page.manager.enqueueLegIfAbsent(createFrame(name, ack), 'hold');
        }
        await vi.advanceTimersByTimeAsync(2_000);
        page.ready.peerIds = OWN_TREE.a;
        await vi.advanceTimersByTimeAsync(1_000);

        expect([...new Set(readNames(page.channels.d!.sent))]).toEqual(names);
    });

    it.each(['hop', 'subtree'] as const)(
        'does not confirm its own %s message without a neighbour whose channel closed before the copy left',
        async (ack) => {
            const page = openPage(deviceAheadMs);
            const message = createFrame('message', ack);
            await page.manager.enqueueLegIfAbsent(message, 'hold');
            page.ready.peerIds = ['c'];
            await vi.advanceTimersByTimeAsync(PROMPT_MS);
            expect(page.channels.d!.sent).toEqual([]);
            page.ready.peerIds = OWN_TREE.a;
            await vi.advanceTimersByTimeAsync(500);
            await acknowledgeAtOrigin(page.manager, {
                msgId: message.id.msgId,
                fromPeerId: 'c',
                logicalRecipientPeerId: 'c',
                status: ack === 'hop' ? 'accepted' : 'subtree-complete',
                key: ROOM_PUBLICATION_CRYPTO
            });
            await vi.advanceTimersByTimeAsync(RECEIPT_ENDED_MS);

            expect(readReceiptEnds(page)).toEqual(['receipt-exhausted']);
        }
    );

    it('gives a late child the frames it relays in their order, then the one that arrives as the channel opens', async () => {
        const relay = createRelay(deviceAheadMs);
        const names = ['first', 'second', 'third', 'fourth'];
        for (const name of names.slice(0, 3)) {
            await relay.receive(await createRelayedFrame(name), 'a');
        }
        await vi.advanceTimersByTimeAsync(1_000);
        await relay.openEdge('d');
        await relay.receive(await createRelayedFrame('fourth'), 'a');
        await vi.advanceTimersByTimeAsync(3_000);

        expect(readNames(await relay.readSent('d'))).toEqual(names);
    });
});

describe('a page whose server time changes while copies wait for a late neighbour', () => {
    useFakeClock();

    it.each([-40_000, -1_000, 1_000, 40_000])('gives the neighbour every copy in order after a jump of %i ms', async (jumpMs) => {
        const page = openPage(0);
        page.ready.peerIds = ['c'];
        const relay = createRelay(0);
        const names = ['first', 'second', 'third'];
        for (const name of names) {
            await page.manager.enqueueLegIfAbsent(createFrame(name, 'none'), 'hold');
            await relay.receive(await createRelayedFrame(name), 'a');
        }
        await vi.advanceTimersByTimeAsync(1_000);
        vi.setSystemTime(Date.now() + jumpMs);
        await vi.advanceTimersByTimeAsync(1_000);
        page.ready.peerIds = OWN_TREE.a;
        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(6_000);

        expect(readNames(page.channels.d!.sent)).toEqual(names);
        expect(readNames(await relay.readSent('d'))).toEqual(names);
    });

    // The browser's session ends with the reading that fails; the row is still there for the next connection.
    it('sends no waiting copy, and fails nothing beside its row, once the server time can no longer be told', async () => {
        const reported: string[] = [];
        vi.spyOn(console, 'error').mockImplementation((where: string) => {
            reported.push(where);
        });
        const page = openPage(0);
        page.ready.peerIds = ['c'];
        await page.manager.enqueueLegIfAbsent(createFrame('message', 'none'), 'hold');
        await vi.advanceTimersByTimeAsync(1_000);
        vi.spyOn(page.resources.clock, 'nowMs').mockImplementation(() => {
            throw new Error('Remote clock observation has expired.');
        });
        page.ready.peerIds = OWN_TREE.a;
        await vi.advanceTimersByTimeAsync(1_000);
        await page.manager.dispose();

        expect(readNames(page.channels.d!.sent)).toEqual([]);
        expect(reported).toEqual(['Retained ALM work failed']);
    });
});
