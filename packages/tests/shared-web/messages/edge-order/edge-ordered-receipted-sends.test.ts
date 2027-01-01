import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RallarRoomMessageChannelDefinition } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALEdgeCopy } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { decodeEdgeCopyHead } from '@shared/alm/edge-delivery/edge-delivery-frames.ts';

import { EdgeRoom, type EdgeRoomFrame } from '../../../shared/alm/edge-delivery/edge-delivery-room-fixture.ts';
import { createEdgeOrderPage, EDGE_ORDER_TEST_MOVES, type EdgeOrderTestMove } from './edge-order-page-fixture.ts';

/** `a` reaches `c` over the relay `b` alone. */
const CHAIN = { a: ['b'], b: ['a', 'c'], c: ['b'] };

/** As long as the director's output waits for a missing message. */
const GAP_WAIT_MS = 3_000;
const MOVES: RallarRoomMessageChannelDefinition = { ...EDGE_ORDER_TEST_MOVES, orderGapWaitMs: GAP_WAIT_MS };
const CHAT: RallarRoomMessageChannelDefinition = { ...MOVES, topicId: 'room.chat', typeId: 'game.chat' };

/** The pages `a` and `c` of an application, each over its page of a real RTC room. */
function createOrderedRoom(sendingSessionIds: readonly string[] | undefined) {
    const room = new EdgeRoom({ layout: CHAIN, sendingSessionIds });
    const sender = createEdgeOrderPage({ sessionId: 'a' });
    const receiver = createEdgeOrderPage({ sessionId: 'c' });
    const seen: number[] = [];
    const gaps: string[] = [];
    receiver.messages.room<EdgeOrderTestMove>({ ...MOVES, onOrderGap: ({ reason }) => void gaps.push(reason) })
        .onRtc(({ n }) => void seen.push(n));
    room.page('c').listen(async (message) => await receiver.deliver('rtc', message));
    return {
        room,
        seen,
        gaps,
        send: async (channel: RallarRoomMessageChannelDefinition, n: number) => {
            await sender.messages.room<EdgeOrderTestMove>(channel).sendRtc({ n });
            // The fixture's room holds its layout under the bare room id.
            const message: ALMessage = { ...sender.sent.rtc.at(-1)!, forwarding: { overlayId: 'room' } };
            await room.page('a').enqueue(message);
            await room.run(50);
            return message;
        }
    };
}

function isToC({ toPeerId }: EdgeRoomFrame): boolean {
    return toPeerId === 'c';
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
});

afterEach(() => {
    vi.useRealTimers();
});

describe('receipted sends on an edge-ordered channel over RTC', () => {
    it.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('reach the application in order over %s when a lost one comes again before its page gives it up', async (way, sendingSessionIds) => {
        const { room, seen, gaps, send } = createOrderedRoom(sendingSessionIds);
        await send(MOVES, 1);
        room.loses = isToC;
        const lost = await send(MOVES, 2);
        room.loses = () => false;
        await send(MOVES, 3);
        expect(seen).toEqual([1]);

        await room.run(GAP_WAIT_MS - 200);

        expect(room.carried.some(({ message }) => isALEdgeCopy(message))).toBe(way === 'this way');
        expect(seen).toEqual([1, 2, 3]);
        expect(gaps).toEqual([]);
        expect(room.readReceipts('a', lost).at(-1)).toMatchObject({ complete: true });
    });

    it('keep a number of their channel, which another topic of the same audience does not move as it does that of the ledger', async () => {
        const { room, send } = createOrderedRoom(undefined);
        const messages = [await send(MOVES, 1), await send(CHAT, 1), await send(MOVES, 2)];

        const channelPositions = messages.map(({ payload }) => JSON.parse(payload.resource).edgeOrder.position);
        const ledgerPositions = room.carried.filter((frame) => isToC(frame) && isALEdgeCopy(frame.message))
            .map(({ message }) => decodeEdgeCopyHead(message)?.stamp.position);

        expect(channelPositions).toEqual([1, 1, 2]);
        expect(ledgerPositions).toEqual([1, 2, 3]);
    });
});
