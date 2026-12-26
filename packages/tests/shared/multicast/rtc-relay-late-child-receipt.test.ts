import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALAckMode, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';

import {
    createLayoutMesh,
    exchangeInto,
    openMeshEdge,
    type LayoutMesh,
    type SessionNextHops,
    type TransportCopy
} from './rtc-layout-mesh-fixture.ts';
import {
    createOriginSnapshot,
    enqueueAndDrain,
    ORIGIN_ROOM,
    readCopies,
    toOriginDirectedSnapshot,
    useFakeClock
} from './rtc-origin-overlay-fixture.ts';

/** The relay `b` below the origin `a`: its child `c` is reachable, the channel to its child `d` opens late or never. */

const TREE: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd'], c: ['b'], d: ['b'] };
const STEP_MS = 100;

interface LateChildExchange {
    readonly mesh: LayoutMesh;
    readonly frame: ALMessage;
    readonly sentAtMs: number;
    readonly carried: TransportCopy[];
}

function createReceiptedFrame(receipt: { readonly ack?: ALAckMode; readonly algo?: 'hop' | 'subtree'; }): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'late-child', contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.message.v1',
        resource: { text: 'late child' },
        options: {
            reliability: 'at-least-once',
            ttlMs: 30_000,
            ack: receipt.ack,
            ...(receipt.algo === undefined ? {} : { qos: { ack: { algo: receipt.algo } } })
        }
    });
}

/** Sends one frame from `a`, opens the edge `b`-`d` after `openMs`, and exchanges until `settleMs` after the send. */
async function exchangeWithLateChild(frame: ALMessage, openMs: number, settleMs: number): Promise<LateChildExchange> {
    const mesh = createLayoutMesh({
        snapshot: toOriginDirectedSnapshot(createOriginSnapshot(Object.keys(TREE), 4), 'c', Date.now()),
        initialTree: TREE,
        sessionIds: Object.keys(TREE),
        openEdgePeerIds: (sessionId) => TREE[sessionId]!.filter((peerId) => ![sessionId, peerId].includes('d')),
        openingEdgePeerIds: (sessionId) => sessionId === 'b' ? ['d'] : sessionId === 'd' ? ['b'] : [],
        copyBudget: 200
    });
    const sentAtMs = Date.now();
    const carried: TransportCopy[] = [];
    await enqueueAndDrain(mesh.origin.manager, frame);
    await exchangeInto(mesh, { totalMs: Math.min(openMs, settleMs), stepMs: STEP_MS, carried });
    if (openMs < settleMs) {
        await openMeshEdge(mesh, 'b', 'd');
        await exchangeInto(mesh, { totalMs: settleMs - openMs, stepMs: STEP_MS, carried });
    }
    return { mesh, frame, sentAtMs, carried };
}

/** When the ACKs crossed an edge, in ms after the send. */
function readAckTimes(exchange: LateChildExchange, edge: string): readonly number[] {
    return exchange.carried
        .filter((copy) => `${copy.fromPeerId}>${copy.toPeerId}` === edge && parseALControlMessage(copy.message)?.type === 'ack')
        .map((copy) => copy.carriedAtMs - exchange.sentAtMs);
}

function readFrameCopyTimes(exchange: LateChildExchange, edge: string): readonly number[] {
    return exchange.carried
        .filter((copy) => `${copy.fromPeerId}>${copy.toPeerId}` === edge && copy.message.id.msgId === exchange.frame.id.msgId)
        .map((copy) => copy.carriedAtMs - exchange.sentAtMs);
}

function readReceiptEnd(settlements: readonly ALDeliverySettlement[]) {
    return settlements.filter((settlement) => settlement.kind === 'acknowledgement' ? settlement.complete : settlement.kind === 'receipt-exhausted');
}

/** The relay's receipt gives up after its three retries of 2 s each. */
const RECEIPT_END_MS = 8_000;
const SETTLE_MS = 25_000;

describe('the receipt of a frame whose child\'s channel opens late', () => {
    useFakeClock();

    it('is confirmed for the subtree only after the child answered, once its channel opened after 5 s', async () => {
        const exchange = await exchangeWithLateChild(createReceiptedFrame({ algo: 'subtree' }), 5_000, SETTLE_MS);
        const [childAckMs] = readAckTimes(exchange, 'd>b');

        expect(readCopies(exchange.mesh.peers.get('d')!.delivered, exchange.frame)).toBe(1);
        expect(readFrameCopyTimes(exchange, 'b>d')).toHaveLength(1);
        expect(childAckMs).toBeGreaterThanOrEqual(5_000);
        expect(childAckMs).toBeLessThan(5_500);
        expect(readReceiptEnd(exchange.mesh.origin.settlements)).toEqual([
            expect.objectContaining({ kind: 'acknowledgement', complete: true, unconfirmedHopPeerIds: [] })
        ]);
        expect(readReceiptEnd(exchange.mesh.origin.settlements)[0]!.atMs - exchange.sentAtMs).toBeGreaterThanOrEqual(childAckMs!);
    });

    it.each([9_000, 12_000, Number.POSITIVE_INFINITY])(
        'runs out for the subtree when the channel opens after %d ms, and the kept copy ends with it',
        async (openMs) => {
            const exchange = await exchangeWithLateChild(createReceiptedFrame({ algo: 'subtree' }), openMs, SETTLE_MS);

            for (const settlements of [exchange.mesh.origin.settlements, exchange.mesh.peers.get('b')!.outboundSettlements]) {
                const [end, ...laterEnds] = readReceiptEnd(settlements);
                expect(end?.kind).toBe('receipt-exhausted');
                expect(end!.atMs - exchange.sentAtMs).toBeGreaterThanOrEqual(RECEIPT_END_MS);
                expect(end!.atMs - exchange.sentAtMs).toBeLessThan(RECEIPT_END_MS + STEP_MS);
                expect(laterEnds).toEqual([]);
            }
            expect(readFrameCopyTimes(exchange, 'b>d')).toEqual([]);
            expect(readCopies(exchange.mesh.peers.get('c')!.delivered, exchange.frame)).toBe(1);
        }
    );

    it.each(
        [
            { title: 'hop', receipt: { algo: 'hop' }, originEnd: 'acknowledgement' },
            { title: 'subtree', receipt: { algo: 'subtree' }, originEnd: 'receipt-exhausted' },
            { title: 'receiver', receipt: { ack: 'all-logical-recipients' }, originEnd: 'receipt-exhausted' }
        ] as const
    )('ends the relay\'s copy after about 8 s, so a child whose channel opens after 11 s misses it: $title', async ({ receipt, originEnd }) => {
        const exchange = await exchangeWithLateChild(createReceiptedFrame(receipt), 11_000, SETTLE_MS);
        const [relayEnd] = readReceiptEnd(exchange.mesh.peers.get('b')!.outboundSettlements);

        expect(relayEnd?.kind).toBe('receipt-exhausted');
        expect(relayEnd!.atMs - exchange.sentAtMs).toBeLessThan(RECEIPT_END_MS + STEP_MS);
        expect(readFrameCopyTimes(exchange, 'b>d')).toEqual([]);
        expect(readReceiptEnd(exchange.mesh.origin.settlements)[0]?.kind).toBe(originEnd);
    });

    it('keeps the relay\'s copy of a frame without a receipt for a child whose channel opens after 11 s', async () => {
        const exchange = await exchangeWithLateChild(createReceiptedFrame({ ack: 'none' }), 11_000, SETTLE_MS);

        expect(readFrameCopyTimes(exchange, 'b>d')).toHaveLength(1);
        expect(readCopies(exchange.mesh.peers.get('d')!.delivered, exchange.frame)).toBe(1);
    });

    it('does not hold up the confirmations of the recipients already reached, and the origin\'s resends give one delivery', async () => {
        const exchange = await exchangeWithLateChild(createReceiptedFrame({ ack: 'all-logical-recipients' }), 5_000, SETTLE_MS);

        expect(readAckTimes(exchange, 'b>a').filter((atMs) => atMs < 1_000).length).toBeGreaterThanOrEqual(2);
        expect(readFrameCopyTimes(exchange, 'a>b').length).toBeGreaterThan(1);
        expect(readFrameCopyTimes(exchange, 'b>d')).toHaveLength(1);
        expect(readCopies(exchange.mesh.peers.get('d')!.delivered, exchange.frame)).toBe(1);
        expect(readReceiptEnd(exchange.mesh.origin.settlements).at(-1)).toMatchObject({
            complete: true,
            unconfirmedRecipientPeerIds: []
        });
    });

    it('confirms a frame to the leader at once while the channel to another child is closed', async () => {
        const exchange = await exchangeWithLateChild(createReceiptedFrame({ ack: 'group-leader' }), Number.POSITIVE_INFINITY, 1_000);

        expect(readReceiptEnd(exchange.mesh.origin.settlements)[0]).toMatchObject({ kind: 'acknowledgement', complete: true });
        expect(readFrameCopyTimes(exchange, 'b>d')).toEqual([]);
    });
});
