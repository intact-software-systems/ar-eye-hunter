import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';

import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import { toAcceptedLayout, type SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    acknowledgeAtOrigin,
    createOriginReceiverMulticast,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    enqueueAndDrain,
    readCopies,
    useFakeClock,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';

/** This page `a` in a tree of five: `b` passes its messages on to `c`, and `d` to `e`. */
const TREE: SessionNextHops = { a: ['b', 'd'], b: ['a', 'c'], c: ['b'], d: ['a', 'e'], e: ['d'] };
/** The next layout, in which `b` passes them on to everybody but `d`. */
const E_BELOW_B: SessionNextHops = { a: ['b', 'd'], b: ['a', 'c', 'e'], c: ['b'], d: ['a'], e: ['b'] };
const SESSION_IDS = Object.keys(TREE);

describe('a receiver receipt over RTC while the channel to one of two neighbours is full', () => {
    useFakeClock();

    it('keeps the send past every retry of the receipt, uncharged, and sends its one copy once the channel takes it', async () => {
        const page = createPage();
        const takeAgain = fillChannel(page, 'd');
        const message = createOriginReceiverMulticast('full');
        await enqueueAndDrain(page.manager, message);
        await acknowledge(page, message, ['b', 'c']);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(countCopies(page, 'd', message)).toBe(0);
        expect(countCopies(page, 'b', message)).toBe(1);
        expect(readEnds(page, message)).toEqual([]);

        takeAgain();
        await vi.advanceTimersByTimeAsync(200);
        expect(countCopies(page, 'd', message)).toBe(1);
        await acknowledge(page, message, ['d', 'e']);
        await vi.advanceTimersByTimeAsync(15_000);
        expect(countCopies(page, 'd', message)).toBe(1);
        expect(readEnds(page, message)).toEqual(['confirmed']);
    });

    it('retries a player over its new neighbour, though the copy for it still waits at the full one', async () => {
        const page = createPage();
        fillChannel(page, 'd');
        const message = createOriginReceiverMulticast('moved');
        await enqueueAndDrain(page.manager, message);
        await acknowledge(page, message, ['b', 'c']);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(countCopies(page, 'b', message)).toBe(1);

        const accepted = toAcceptedLayout(createSnapshot(), { tree: E_BELOW_B, version: 2 }, 'a');
        page.groups.accept('room', accepted.snapshot);
        page.acceptOverlay(accepted.overlay);
        // Well inside the overlap in which the message still goes to its old neighbours too.
        await vi.advanceTimersByTimeAsync(3_000);
        expect(countCopies(page, 'b', message)).toBeGreaterThan(1);
        expect(countCopies(page, 'd', message)).toBe(0);
    });
});

function createSnapshot() {
    return createOriginSnapshot(SESSION_IDS, 4);
}

function createPage(): RtcOriginOverlayFixture {
    return createRtcOriginOverlayFixture({
        snapshot: createSnapshot(),
        nextHopPeerIds: TREE.a!,
        nextHopsBySessionId: TREE
    });
}

/** Holds the peer's channel at its high watermark until the answer is called. */
function fillChannel(page: RtcOriginOverlayFixture, peerId: string): () => void {
    const { channel } = page.channels[peerId]!;
    const health = channel.readHealth();
    const full = vi.spyOn(channel, 'readHealth').mockReturnValue({
        ...health,
        bufferedAmount: health.flowControl.highWatermarkBytes
    });
    return () => void full.mockReturnValue(health);
}

async function acknowledge(
    page: RtcOriginOverlayFixture,
    message: ALMessage,
    recipientPeerIds: readonly string[]
): Promise<void> {
    for (const logicalRecipientPeerId of recipientPeerIds) {
        const fromPeerId = ['b', 'c'].includes(logicalRecipientPeerId) ? 'b' : 'd';
        await acknowledgeAtOrigin(page.manager, {
            msgId: message.id.msgId,
            fromPeerId,
            logicalRecipientPeerId,
            status: 'delivered',
            key: ROOM_PUBLICATION_CRYPTO
        });
    }
}

function countCopies(page: RtcOriginOverlayFixture, peerId: string, message: ALMessage): number {
    return readCopies(page.channels[peerId]!.sent, message);
}

/** How the sender was told the message ended. */
function readEnds(page: RtcOriginOverlayFixture, message: ALMessage): readonly string[] {
    const toEnd = (settled: ALDeliverySettlement): readonly string[] =>
        settled.kind === 'acknowledgement' && settled.complete ? ['confirmed'] : settled.kind === 'receipt-exhausted'
            ? [settled.kind]
            : [];
    return page.settlements.filter(({ msgId }) => msgId === message.id.msgId).flatMap(toEnd);
}
