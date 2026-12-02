import { describe, expect, it, vi } from 'vitest';

import {
    toBrowserRtcOverlayALRuntimeStoreId,
    toBrowserWsClientALRuntimeStoreId
} from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import { createBrowserALVolatileOutboundRuntimeStores } from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type {
    ALOutboundMessageRuntime,
    ALVolatileOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';

import {
    createOutboundTestRuntimeFor,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner
} from '../../shared/alm/outbound-runtime-test-fixture.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import '../../setup-browser-indexeddb.ts';
import { createDefaultVolatileSessionBudget } from '../default-volatile-session-budget.ts';

const SESSION_ID = 'a';

describe('a volatile latest-value send handed over to WS, then superseded by a send that stays on RTC (ruling 10)', () => {
    it('reads the handed-over copy superseded on its WS leg, which settles its next attempt superseded', async () => {
        const session = createVolatileHandOverSession();
        const first = await session.admitOnRtc('position-1');
        await session.origin.manager.handOver(first.id.msgId);
        const handedOver = await session.ws.enqueueIfAbsent(first);
        expect(handedOver.verdict.kind, handedOver.reason).toBe('admitted');
        expect(await session.volatile.ws.admissionStore.hasSentMessageAdmission(first.id.msgId)).toBe(true);

        await session.admitOnRtc('position-2');

        const [superseded] = await session.volatile.ws.admissionStore.readMessageSupersedence([first]);
        expect(superseded).toEqual({ status: 'fulfilled', value: true });
        // The prepared send rechecks this guard before its carrier runs, and settles the attempt `superseded`.
        expect(await session.volatile.ws.admissionStore.readSendGuards(first)).toEqual({ kind: 'superseded' });
    });
});

/** Both carriers' volatile pairs of the session, as the browser composition builds them. */
interface SessionVolatileStores {
    readonly ws: ALVolatileOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly rtc: ALVolatileOutboundRuntimeStores<ALOutboundTransportMessage>;
}

interface VolatileHandOverSession {
    readonly volatile: SessionVolatileStores;
    readonly origin: RtcOriginOverlayFixture;
    readonly ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    /** One unsequenced latest-value room send on the RTC volatile lane, as its next hop b captured it. */
    admitOnRtc(name: string): Promise<ALMessage>;
}

function createVolatileHandOverSession(): VolatileHandOverSession {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
    const durable = createSharedHeadCarrierStores(SESSION_ID, backend);
    const volatile = createSessionVolatileStores();
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b'], 1),
        nextHopPeerIds: ['b'],
        stores: durable.rtc,
        volatileStores: volatile.rtc
    });
    const ws = createOutboundTestRuntimeFor({
        stores: durable.ws,
        volatileStores: volatile.ws,
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID),
        sendPreparedMessage: async () => ({ status: 'not-ready', submissionAttempted: false })
    });
    let sent = 0;
    return {
        volatile,
        origin,
        ws,
        admitOnRtc: async (name) => {
            const admitted = await origin.manager.enqueueLegIfAbsent(createLatestPosition(name), 'hand-over');
            expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
            expect(await volatile.rtc.admissionStore.hasSentMessageAdmission(admitted.message.id.msgId)).toBe(true);
            sent += 1;
            await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(sent));
            return admitted.message;
        }
    };
}

function createSessionVolatileStores(): SessionVolatileStores {
    const budget = createDefaultVolatileSessionBudget();
    const clocks = { nowMs: Date.now, workNowMs: Date.now };
    return {
        ws: createBrowserALVolatileOutboundRuntimeStores(toBrowserWsClientALRuntimeStoreId(SESSION_ID), budget, clocks),
        rtc: createBrowserALVolatileOutboundRuntimeStores(toBrowserRtcOverlayALRuntimeStoreId(SESSION_ID), budget, clocks)
    };
}

/** The session's unsequenced latest-value position on the key `position`, volatile by default. */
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
                qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'position' } } }
            }
        }
    );
}
