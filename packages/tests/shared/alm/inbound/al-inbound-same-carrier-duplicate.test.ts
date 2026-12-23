import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

import type { ALAckMode } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import { createInboundTestRoomMessage } from '../create-inbound-test-room-message.ts';
import {
    createInboundTestBackendStores,
    createInboundTestRuntime,
    INBOUND_TEST_SENDER_PEER_ID,
    runInboundWorkDueNow,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';

const ARRIVALS: Readonly<Record<ALDeliveryCarrier, ALInboundMessageRuntime.Source>> = {
    rtc: { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID },
    ws: { kind: 'trusted-server' }
};

/**
 * A sender's work loop that runs a completed send again puts the same message, msgId and content, on the same carrier a
 * second time. The receiver's admission meets the first copy's dedup row: one delivery, and no second receipt.
 */
describe('a second copy over the same carrier of a message a session already admitted', () => {
    it.each<[ALDeliveryCarrier, InboundTestStorage, ALAckMode, ALDurabilityAlgo]>([
        ['rtc', 'memory', 'none', 'volatile'],
        ['rtc', 'memory', 'receiver', 'volatile'],
        ['rtc', 'indexeddb', 'receiver', 'local-inbox'],
        ['ws', 'memory', 'none', 'volatile'],
        ['ws', 'memory', 'receiver', 'volatile'],
        ['ws', 'indexeddb', 'receiver', 'local-inbox']
    ])('is its duplicate over %s: one delivery, no second receipt (%s, ack %s, %s)', async (carrier, storage, ack, durability) => {
        const { stores } = createInboundTestBackendStores({
            namespace: `same-carrier-${carrier}-${storage}-${ack}`,
            storage,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const receiver = createInboundTestRuntime({ carrier, stores, effectWorkerId: `al-inbound:same-carrier-${carrier}-${storage}` });
        await receiver.runtime.ready();
        const message = createInboundTestRoomMessage(`same-carrier-${carrier}-${storage}-${ack}`, ack, durability);

        expect((await receiver.runtime.admitIncomingMessage(message, ARRIVALS[carrier])).right).toEqual({ kind: 'admitted' });
        await runInboundWorkDueNow(receiver);
        const receiptsAfterFirst = receiver.controlSends.flat().length;
        expect((await receiver.runtime.admitIncomingMessage(message, ARRIVALS[carrier])).right)
            .toEqual({ kind: 'duplicate', cause: 'dedup-row' });
        await runInboundWorkDueNow(receiver);

        expect(receiver.deliveredMessages.map((delivered) => delivered.id.msgId)).toEqual([message.id.msgId]);
        expect(receiptsAfterFirst).toBe(ack === 'none' ? 0 : 1);
        expect(receiver.controlSends.flat()).toHaveLength(receiptsAfterFirst);
    });
});
