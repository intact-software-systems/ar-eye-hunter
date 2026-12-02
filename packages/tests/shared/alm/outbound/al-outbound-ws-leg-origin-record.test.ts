import { describe, expect, it, vi } from 'vitest';

import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALRoute,
    type ALAckMode,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';

import '../../../setup-browser-indexeddb.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../multicast/rtc-origin-overlay-fixture.ts';
import {
    createOutboundTestRuntimeFor,
    createServerReceipt,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner
} from '../outbound-runtime-test-fixture.ts';

/** The browser session both carriers send for. */
const SESSION_ID = 'a';

describe('the WS leg of a session whose carriers share a track: the origin\'s record and carrier prior', () => {
    it('states, on a fresh WS-leg send, every recipient\'s last RTC sequence and the last sequence WS sent before', async () => {
        const { ws, origin } = createFallbackSession();
        await sendOnRtc(origin, 'rtc-1', 1);

        const second = await sendOnWs(ws, createRoomBroadcast('fallback-2'));
        const third = await sendOnWs(ws, createRoomBroadcast('fallback-3'));
        await sendOnRtc(origin, 'rtc-4', 2);
        const fifth = await sendOnWs(ws, createRoomBroadcast('fallback-5'));

        expect(second.ordering).toMatchObject({
            seq: 2,
            originPriorSeqByRecipient: { b: 1, c: 1, d: 1 },
            carrierPriorSeq: 0
        });
        expect(third.ordering).toMatchObject({
            seq: 3,
            originPriorSeqByRecipient: { b: 1, c: 1, d: 1 },
            carrierPriorSeq: 2
        });
        expect(fifth.ordering).toMatchObject({
            seq: 5,
            originPriorSeqByRecipient: { b: 4, c: 4, d: 4 },
            carrierPriorSeq: 3
        });
    });

    it('states an empty record on a WS-leg send of a track RTC never sent', async () => {
        const { ws } = createFallbackSession();

        const first = await sendOnWs(ws, createRoomBroadcast('fallback-1'));

        expect(first.ordering).toMatchObject({ seq: 1, originPriorSeqByRecipient: {}, carrierPriorSeq: 0 });
    });

    it('states, on a handed-over RTC envelope, each frozen recipient\'s prior before that envelope\'s own sequence', async () => {
        const { ws, origin, handedOver } = createFallbackSession();
        const fallback = createRoomBroadcast('fallback-1', 'all-logical-recipients');
        await sendOnWs(ws, fallback);
        // The server routed the WS leg to b and c only: d was never sent 1.
        await ws.acceptReceipt(createServerReceipt(fallback, 'admitted', ['b', 'c']));
        // The envelope the RTC admission fixed, as the fallback watch re-admits it on WS.
        const { message: rtc } = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2'), 'hand-over');
        handedOver.add(rtc.id.msgId);

        const copy = await sendOnWs(ws, rtc);

        // The RTC-minted sequence and record stay; the RTC admission already moved b, c and d to 2.
        expect(copy.ordering).toEqual({
            ...rtc.ordering,
            originPriorSeqByRecipient: { b: 1, c: 1, d: 0 },
            carrierPriorSeq: 1
        });
    });

    it('states nothing on the RTC leg\'s own envelope', async () => {
        const { origin } = createFallbackSession();

        const rtc = await sendOnRtc(origin, 'rtc-1', 1);

        expect(rtc.ordering?.originPriorSeqByRecipient).toBeUndefined();
        expect(rtc.ordering?.carrierPriorSeq).toBeUndefined();
    });
});

interface FallbackSession {
    readonly ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    readonly origin: RtcOriginOverlayFixture;
    /** The msgIds the WS leg plans at stage `hand-over`, as `enqueueHandedOverIfAbsent` marks them. */
    readonly handedOver: Set<string>;
}

/** The WS carrier runtime and the RTC origin of one session, minting on one head per track, sending to b, c and d. */
function createFallbackSession(): FallbackSession {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
    const stores = createSharedHeadCarrierStores(SESSION_ID, backend);
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 1),
        nextHopPeerIds: ['b'],
        stores: stores.rtc
    });
    const handedOver = new Set<string>();
    const ws = createOutboundTestRuntimeFor({
        stores: stores.ws,
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID, handedOver),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    return { ws, origin, handedOver };
}

/** The RTC origin's room multicast, as the `count`th copy its next hop b captured. */
async function sendOnRtc(origin: RtcOriginOverlayFixture, name: string, count: number): Promise<ALMessage> {
    await origin.manager.enqueueLegIfAbsent(createRoomMulticast(name), 'hand-over');
    await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(count));
    return origin.channels.b!.sent[count - 1]!;
}

/** The message as the WS leg admitted it. */
async function sendOnWs(
    ws: Pick<ALOutboundMessageRuntime<ALOutboundTransportMessage>, 'enqueueIfAbsent'>,
    message: ALMessage
): Promise<ALMessage> {
    const result = await ws.enqueueIfAbsent(message);
    expect(result.verdict.kind, result.reason).toBe('admitted');
    return result.message;
}

/** A WS room broadcast of the session on the ordering key `chat`, asking its outbound for the sequence. */
function createRoomBroadcast(name: string, ack?: ALAckMode): ALMessage {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: SESSION_ID,
            route: newALRoute('room.chat', ORIGIN_ROOM.groupId, name),
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: { name },
            options: { groupRef: ORIGIN_ROOM, ttlMs: 30_000, ack, ordering: { orderingKey: 'chat' } }
        }
    );
}

/** The RTC room multicast of the session on the same track. */
function createRoomMulticast(name: string): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: SESSION_ID,
            route: newALRoute('room.chat', ORIGIN_ROOM.groupId, name),
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: { name },
            options: { ttlMs: 30_000, orderingKey: 'chat' }
        }
    );
}
