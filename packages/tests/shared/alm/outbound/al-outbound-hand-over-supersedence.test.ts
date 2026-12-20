import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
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
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner,
    type SharedHeadCarrierStores
} from '../outbound-runtime-test-fixture.ts';

const SESSION_ID = 'a';

describe('a latest-value send handed over to WS, then superseded by a send that stays on RTC', () => {
    it('reads the handed-over copy superseded on its WS leg, which settles its next attempt superseded', async () => {
        const session = createHandOverSession();
        const first = await session.admitOnRtc('position-1');
        await session.origin.manager.handOver(first.id.msgId);
        session.handedOver.add(first.id.msgId);
        const handedOver = await session.ws.enqueueIfAbsent(first);
        expect(handedOver.verdict.kind, handedOver.reason).toBe('admitted');

        await session.admitOnRtc('position-2');

        const [superseded] = await session.stores.ws.admissionStore.readMessageSupersedence([first]);
        expect(superseded).toEqual({ status: 'fulfilled', value: true });
        // The prepared send rechecks this guard before its carrier runs, and settles the attempt `superseded`.
        expect(await session.stores.ws.admissionStore.readSendGuards(first, 'receipted')).toEqual({ kind: 'superseded' });
    });
});

interface HandOverSession {
    readonly stores: SharedHeadCarrierStores;
    readonly origin: RtcOriginOverlayFixture;
    readonly ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    readonly handedOver: Set<string>;
    /** One latest-value room send on the RTC leg, as its next hop b captured it. */
    admitOnRtc(name: string): Promise<ALMessage>;
}

function createHandOverSession(): HandOverSession {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
    const stores = createSharedHeadCarrierStores(SESSION_ID, backend);
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b'], 1),
        nextHopPeerIds: ['b'],
        stores: stores.rtc
    });
    const handedOver = new Set<string>();
    const ws = createOutboundTestRuntimeFor({
        stores: stores.ws,
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID, handedOver),
        sendPreparedMessage: async () => ({ status: 'not-ready', submissionAttempted: false })
    });
    let sent = 0;
    return {
        stores,
        origin,
        ws,
        handedOver,
        admitOnRtc: async (name) => {
            const admitted = await origin.manager.enqueueLegIfAbsent(createLatestPosition(name), 'hand-over');
            expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
            sent += 1;
            await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(sent));
            return admitted.message;
        }
    };
}

/** The session's latest-value position on the key `position`, ordered on the track `moves`. */
function createLatestPosition(name: string): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: SESSION_ID,
            route: newALRoute('room.position', ORIGIN_ROOM.groupId, 'position'),
            groupRef: ORIGIN_ROOM,
            typeId: 'room.position.v1',
            resource: { name },
            options: {
                ttlMs: 30_000,
                orderingKey: 'moves',
                qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'position' } } }
            }
        }
    );
}
