import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';

import type { ALAckMode, ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALInboundMessageRuntime, ALVolatileInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { computeALInboundPlanningObservations } from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import { createInboundTestRoomMessage } from '../create-inbound-test-room-message.ts';
import {
    createInboundTestBackendStores,
    createInboundTestRuntime,
    INBOUND_TEST_SENDER_PEER_ID,
    readInboundTestDecisionSurface,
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
        expect((await receiver.overWs.runtime.admitIncomingMessage(message, WS_ARRIVAL)).right).toEqual({ kind: 'duplicate', cause: 'dedup-row' });
        await drainBoth(receiver);

        expect([...receiver.overRtc.deliveredMessages, ...receiver.overWs.deliveredMessages].map((delivered) => delivered.payload.resource))
            .toEqual([message.payload.resource]);
        expect(Object.keys((await readOwner(receiver, message))!).toSorted())
            .toEqual(['deliveredLocally', 'msgId', 'senderId', 'source', 'supersedenceKey']);
    });

    // The volatile lane's sweep reclaims an unreceipted admission's owner row and keeps its live-id marker (ruled
    // 2026-12-02), which holds only whether that admission delivered here: the first admission is its origin's, so a copy
    // under another dedup key is its duplicate by the live id.
    it('is the RTC copy\'s duplicate over WS under another dedup key after the volatile sweep: one delivery', async () => {
        const receiver = await createVolatileTwoCarrierReceiver();
        const message = createInboundTestRoomMessage('cross-carrier-volatile-swept', 'none', 'volatile');
        const underAnotherKey: ALMessage = {
            ...message,
            qos: { ...message.qos, dedup: { algo: 'msg-id+sender', opts: { windowMs: 60_000 } } }
        };

        expect((await receiver.overRtc.runtime.admitIncomingMessage(message, RTC_ARRIVAL)).right).toEqual({ kind: 'admitted' });
        await drainVolatile(receiver);
        receiver.volatileStores.evictExpired();
        const swept = await readInboundTestDecisionSurface(receiver.volatileStores.admissionStore, underAnotherKey);
        expect((await receiver.overWs.runtime.admitIncomingMessage(underAnotherKey, WS_ARRIVAL)).right)
            .toEqual({ kind: 'duplicate', cause: 'live-id' });
        await drainVolatile(receiver);

        expect(swept.observations).toMatchObject({ messageOwner: undefined, liveIdMarker: { held: { deliveredLocally: true } } });
        expect(Object.keys(swept.observations.liveIdMarker!.held!)).toEqual(['deliveredLocally']);
        expect([...receiver.overRtc.deliveredMessages, ...receiver.overWs.deliveredMessages].map((delivered) => delivered.payload.resource))
            .toEqual([message.payload.resource]);
    });
});

describe('a copy over WS whose reads the RTC copy\'s commit falls between', () => {
    it.each([1, 2, 3, 4])('is receipted on both carriers when that commit falls after read %i', async (readCount) => {
        const receiver = await createTwoCarrierReceiver('memory');
        const message = createInboundTestRoomMessage(`commit-after-read-${readCount}`, 'receiver', 'local-inbox');
        const committed = commitAfterRead(receiver.backend, readCount, async () => {
            expect((await receiver.overRtc.runtime.admitIncomingMessage(message, RTC_ARRIVAL)).right).toEqual({ kind: 'admitted' });
        });

        await receiver.overWs.runtime.admitIncomingMessage(message, WS_ARRIVAL);
        await drainBoth(receiver);

        expect(committed).toHaveBeenCalledOnce();
        expect(readAckStatuses(receiver.overRtc)).toEqual(['delivered']);
        expect(readAckStatuses(receiver.overWs)).toEqual(['delivered']);
        expect(receiver.overRtc.delivered.length + receiver.overWs.delivered.length).toBe(1);
    });
});

describe('one read of a message whose first copy commits between its owner row and its dedup row', () => {
    it('holds both rows, so the copy is a duplicate by its dedup row', async () => {
        const receiver = await createTwoCarrierReceiver('memory');
        const message = createInboundTestRoomMessage('commit-between-rows', 'receiver', 'local-inbox');
        commitAfterRead(receiver.backend, 1, async () => {
            await receiver.overRtc.runtime.admitIncomingMessage(message, RTC_ARRIVAL);
        });

        const read = await readInboundTestDecisionSurface(receiver.overWs.stores.admissionStore, message);

        expect(read.observations.messageOwner).toBeDefined();
        expect(computeALInboundPlanningObservations(read).duplicateCause).toBe('dedup-row');
    });
});

/** Runs `commit` once, after row read `readCount` of the backend's next read session. */
function commitAfterRead(backend: TwoCarrierReceiver['backend'], readCount: number, commit: () => Promise<void>) {
    const readWithin = backend.readWithin.bind(backend);
    const committed = vi.fn(commit);
    let reads = 0;
    vi.spyOn(backend, 'readWithin').mockImplementationOnce((read) =>
        readWithin((session) =>
            read({
                read: async (key, decode) => {
                    const value = await session.read(key, decode);
                    reads += 1;
                    if (reads === readCount) {
                        await committed();
                    }
                    return value;
                },
                list: (prefix, decode) => session.list(prefix, decode),
                readWork: (key) => session.readWork(key)
            })
        )
    );
    return committed;
}

function readAckStatuses(fixture: InboundTestRuntime) {
    return fixture.controlSends.flat().map(parseALControlMessage)
        .flatMap((control) => control?.type === 'ack' ? [control.payload.status] : []);
}

/** Both carriers over one durable pair and the session's production volatile pair, with its sweep. */
interface VolatileTwoCarrierReceiver {
    readonly overRtc: InboundTestRuntime;
    readonly overWs: InboundTestRuntime;
    readonly volatileStores: ALVolatileInboundRuntimeStores;
}

async function createVolatileTwoCarrierReceiver(): Promise<VolatileTwoCarrierReceiver> {
    const namespace = 'cross-carrier-volatile';
    const { stores } = createInboundTestBackendStores({
        namespace,
        storage: 'memory',
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const volatileStores = createVolatileALInboundRuntimeStores({ namespace }, undefined);
    const overRtc = createInboundTestRuntime({ carrier: 'rtc', stores, volatileStores, effectWorkerId: 'al-inbound:cross-carrier-rtc-volatile' });
    const overWs = createInboundTestRuntime({ carrier: 'ws', stores, volatileStores, effectWorkerId: 'al-inbound:cross-carrier-ws-volatile' });
    await overRtc.runtime.ready();
    await overWs.runtime.ready();
    return { overRtc, overWs, volatileStores };
}

async function drainVolatile(receiver: VolatileTwoCarrierReceiver): Promise<void> {
    for (const fixture of [receiver.overRtc, receiver.overWs]) {
        await runInboundWorkDueNow({ ...fixture, stores: receiver.volatileStores });
    }
}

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
