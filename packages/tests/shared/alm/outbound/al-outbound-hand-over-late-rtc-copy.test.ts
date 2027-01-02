import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALOrderingPriorSeq } from '@shared/al-contracts/al-runtime.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';

import '../../../setup-browser-indexeddb.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type CapturedChannel,
    type RtcOriginOverlayFixture
} from '../../multicast/rtc-origin-overlay-fixture.ts';
import { createInboundTestRuntime, createInboundTestStores, runInboundWorkDueNow } from '../inbound-runtime-test-fixture.ts';
import {
    createOutboundTestRuntimeFor,
    createServerOrderingReport,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner
} from '../outbound-runtime-test-fixture.ts';

/** The browser session both carriers send for; its RTC next hop b relays to c and d. */
const SESSION_ID = 'a';

describe('a handed-over sequence the WS dequeue dropped d from, as d\'s own receiver admits the RTC copies', () => {
    it('delivers 1, 2, 3 at d when RTC had put 2 on the wire toward d and its late copy arrives after 3', async () => {
        const session = createFallbackSession();
        const one = await sendOnRtc(session, 'rtc-1');
        const admitted = await admitOnRtc(session, 'rtc-2');
        // RTC sent 2 to b before the hand-over: the copy is on its way to d.
        await vi.waitFor(() => expect(session.origin.channels.b!.sent).toHaveLength(2));
        const two = session.origin.channels.b!.sent[1]!;
        await handOverAndDrop(session, admitted);

        const three = await sendOnRtc(session, 'rtc-3');

        // No note for d: RTC may have reached it, so 3 states d at 2 and d waits for 2's copy.
        expect(resolveALOrderingPriorSeq(three, 'd')).toBe(2);
        expect(await deliverAtD('late-copy', [one, three, two])).toEqual([1, 2, 3]);
        expect(await deliverAtD('wire-order', [one, two, three])).toEqual([1, 2, 3]);
    }, 20_000);

    it('delivers 1, 3 at d when RTC never put 2 on the wire toward d: the report notes d, and 3 states d at 1', async () => {
        const session = createFallbackSession();
        const one = await sendOnRtc(session, 'rtc-1');
        const reopen = closeChannel(session.origin.channels.b!);
        const admitted = await admitOnRtc(session, 'rtc-2');
        await handOverAndDrop(session, admitted);
        reopen();

        const three = await sendOnRtc(session, 'rtc-3');

        expect(session.origin.channels.b!.sent.map((sent) => sent.route.resourceId)).toEqual(['rtc-1', 'rtc-3']);
        expect(resolveALOrderingPriorSeq(three, 'd')).toBe(1);
        expect(await deliverAtD('never-sent', [one, three])).toEqual([1, 3]);
    }, 20_000);
});

interface FallbackSession {
    readonly ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    readonly origin: RtcOriginOverlayFixture;
    /** The msgIds the WS leg plans at stage `hand-over`, as `enqueueHandedOverIfAbsent` marks them. */
    readonly handedOver: Set<string>;
}

/** The WS leg and the RTC origin of one session, minting on one head per track, sending to b, c and d. */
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
        volatileStores: createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeALOutboundTransportMessage },
            createVolatileALOutboundMemory({}, undefined)
        ),
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID, handedOver),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    return { ws, origin, handedOver };
}

/** The RTC copy b captured of a room send of the track, admitted and sent before this returns. */
async function sendOnRtc(session: FallbackSession, name: string): Promise<ALMessage> {
    const { message } = await session.origin.manager.enqueueLegIfAbsent(createRoomMulticast(name), 'hand-over');
    const toCopy = () => session.origin.channels.b!.sent.find((sent) => sent.id.msgId === message.id.msgId);
    await vi.waitFor(() => expect(toCopy()).toBeDefined(), { timeout: 4_000 });
    return toCopy()!;
}

/** A receipt-tracked room send the RTC origin admitted, as the fallback watch would hand it over. */
async function admitOnRtc(session: FallbackSession, name: string): Promise<ALMessage> {
    const admitted = await session.origin.manager.enqueueLegIfAbsent(
        createRoomMulticast(name, 'all-logical-recipients'),
        'hand-over'
    );
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    return admitted.message;
}

/** Hands the RTC send to the WS leg, whose server dequeue sends b and c and drops d, as its report says. */
async function handOverAndDrop(session: FallbackSession, rtc: ALMessage): Promise<void> {
    await session.origin.manager.handOver(rtc.id.msgId);
    session.handedOver.add(rtc.id.msgId);
    const handedOver = await session.ws.enqueueIfAbsent(rtc);
    expect(handedOver.verdict.kind, handedOver.reason).toBe('admitted');
    expect(await session.ws.acceptServerControl(createServerOrderingReport(handedOver.message, ['b', 'c', 'd'], ['d'])))
        .toEqual({ kind: 'committed' });
}

/** The sequences d's own RTC receiver delivers, the copies arriving from b in the order given. */
async function deliverAtD(name: string, copies: readonly ALMessage[]): Promise<readonly (number | undefined)[]> {
    const namespace = `late-rtc-copy-${name}-${crypto.randomUUID()}`;
    const fixture = createInboundTestRuntime({
        carrier: 'rtc',
        selfPeerId: 'd',
        orderingObserver: 'addressed',
        canDispatchMessage: () => true,
        stores: createInboundTestStores({
            namespace,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        }),
        random: () => 0,
        effectWorkerId: namespace
    });
    for (const copy of copies) {
        await fixture.runtime.admitIncomingMessage(copy, { kind: 'rtc-peer', peerId: 'b' });
        await runInboundWorkDueNow(fixture);
    }
    fixture.runtime.dispose();
    return fixture.deliveredMessages.map((msg) => msg.ordering?.seq);
}

/** The channel answers every send as one not open, as a link the fallback watch hands over from does, until reopened. */
function closeChannel({ channel }: CapturedChannel): () => void {
    const send = vi.mocked(channel.sendMessage);
    const open = send.getMockImplementation()!;
    send.mockImplementation(() => ({ status: 'closed', reason: 'Data channel not open', bufferedAmount: 0 }));
    return () => send.mockImplementation(open);
}

function createRoomMulticast(name: string, ack?: 'all-logical-recipients'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SESSION_ID,
        route: newALRoute('room.chat', ORIGIN_ROOM.groupId, name),
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.message.v1',
        resource: { name },
        options: { ttlMs: 30_000, orderingKey: 'chat', ack }
    });
}
