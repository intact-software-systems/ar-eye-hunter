import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

import type { ALAckMode, ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import { createInboundTestRoomMessage } from '../create-inbound-test-room-message.ts';
import {
    createInboundTestBackendStores,
    createInboundTestRuntime,
    INBOUND_TEST_SENDER_PEER_ID,
    runInboundWorkDueNow,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';
import { readInboundTestMessageOwner } from '../read-inbound-test-message-owner.ts';

const RTC_ARRIVAL: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID };
const WS_ARRIVAL: ALInboundMessageRuntime.Source = { kind: 'trusted-server' };

/** One receiving session whose RTC and WS carriers share one inbound store, as a browser page's carriers do. */
interface TwoCarrierReceiver {
    readonly overRtc: InboundTestRuntime;
    readonly overWs: InboundTestRuntime;
    readonly backend: ReturnType<typeof createInboundTestBackendStores>['backend'];
    readonly namespace: string;
}

/**
 * Q3: the first admission of a message id owns it, whichever carrier brought it; a later copy over the other carrier
 * is its duplicate, whatever receipt it asks, and the owner row it wrote carries no other mark.
 */
describe('a copy over the other carrier of a message a session already admitted', () => {
    it.each<[InboundTestStorage, ALAckMode, ALDurabilityAlgo]>([
        ['memory', 'none', 'volatile'],
        ['memory', 'receiver', 'volatile'],
        ['indexeddb', 'receiver', 'local-inbox']
    ])('is the RTC copy\'s duplicate over WS: one delivery (%s, %s)', async (storage, ack, durability) => {
        const receiver = await createTwoCarrierReceiver(storage);
        const message = createInboundTestRoomMessage(`cross-carrier-${storage}-${ack}`, ack, durability);

        expect((await receiver.overRtc.runtime.admitIncomingMessage(message, RTC_ARRIVAL)).right).toEqual({ kind: 'admitted' });
        await drainBoth(receiver);
        expect((await receiver.overWs.runtime.admitIncomingMessage(message, WS_ARRIVAL)).right).toEqual({ kind: 'duplicate' });
        await drainBoth(receiver);

        expect([...receiver.overRtc.deliveredMessages, ...receiver.overWs.deliveredMessages].map((delivered) => delivered.payload.resource))
            .toEqual([message.payload.resource]);
        expect(Object.keys((await readOwner(receiver, message))!).toSorted())
            .toEqual(['deliveredLocally', 'msgId', 'senderId', 'source', 'supersedenceKey']);
    });
});

async function createTwoCarrierReceiver(storage: InboundTestStorage): Promise<TwoCarrierReceiver> {
    const namespace = `cross-carrier-${storage}`;
    const { backend, stores } = createInboundTestBackendStores({
        namespace,
        storage,
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const overRtc = createInboundTestRuntime({ carrier: 'rtc', stores, effectWorkerId: `al-inbound:cross-carrier-rtc-${storage}` });
    const overWs = createInboundTestRuntime({ carrier: 'ws', stores, effectWorkerId: `al-inbound:cross-carrier-ws-${storage}` });
    await overRtc.runtime.ready();
    await overWs.runtime.ready();
    return { overRtc, overWs, backend, namespace };
}

async function readOwner(receiver: TwoCarrierReceiver, message: ALMessage) {
    const { backend, namespace } = receiver;
    return await readInboundTestMessageOwner({ backend, namespace, msgId: message.id.msgId, senderId: message.id.senderId });
}

async function drainBoth(receiver: TwoCarrierReceiver): Promise<void> {
    await runInboundWorkDueNow(receiver.overRtc);
    await runInboundWorkDueNow(receiver.overWs);
}
