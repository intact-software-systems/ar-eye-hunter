import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    createBrowserALVolatileOutboundStores,
    type BrowserALVolatileOutboundStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import {
    newALMulticastMessage,
    newALRoute,
    newALUnicastMessage,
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

import {
    createFirstServerReceipt,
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

afterEach(() => {
    vi.restoreAllMocks();
});

describe('a volatile latest-value send handed over to WS, then superseded by a send that stays on RTC (ruling 10)', () => {
    it('reads the handed-over copy superseded on its WS leg, which settles its next attempt superseded', async () => {
        const session = createVolatileHandOverSession();
        const first = await session.admitOnRtc('position-1');
        await session.handOverToWs(first);

        await session.admitOnRtc('position-2');

        const [superseded] = await session.volatile.wsClient.admissionStore.readMessageSupersedence([first]);
        expect(superseded).toEqual({ status: 'fulfilled', value: true });
        // The prepared send rechecks this guard before its carrier runs, and settles the attempt `superseded`.
        expect(await session.volatile.wsClient.admissionStore.readSendGuards(first, 'receipted')).toEqual({ kind: 'superseded' });
    });

    it('keeps the backend for the RTC pair after the WS runtime is disposed, so its later send still supersedes', async () => {
        const session = createVolatileHandOverSession();
        const first = await session.admitOnRtc('position-1');
        await session.handOverToWs(first);
        await session.ws.dispose();

        await session.admitOnRtc('position-2');

        expect(await session.volatile.wsClient.admissionStore.readSendGuards(first, 'receipted')).toEqual({ kind: 'superseded' });
    });
});

describe('the one memory backend both carriers\' volatile pairs share', () => {
    it('is swept whole by one pass, which either carrier\'s lane may run, and leaves the live rows of both pairs', async () => {
        let nowMs = Date.now();
        const clock = () => nowMs;
        const volatile = createBrowserALVolatileOutboundStores(SESSION_ID, createDefaultVolatileSessionBudget(), {
            nowMs: clock,
            workNowMs: clock
        });
        const backend = readSweptBackend(volatile);
        const admitOn = async (carrier: keyof BrowserALVolatileOutboundStores, name: string, ttlMs: number) =>
            await admitHeldVolatileSend({ stores: volatile[carrier], message: createRoomSend(name, nowMs, { ttlMs }), clock });
        const expiring = [await admitOn('wsClient', 'ws-expiring', 30_000), await admitOn('rtcOverlay', 'rtc-expiring', 30_000)];
        const live = [await admitOn('wsClient', 'ws-live', 240_000), await admitOn('rtcOverlay', 'rtc-live', 240_000)];
        nowMs += 2 * 60_000;
        expect(readHeldMsgIds(backend, [...expiring, ...live])).toEqual([...expiring, ...live]);

        volatile.rtcOverlay.evictExpired();

        expect(readHeldMsgIds(backend, [...expiring, ...live])).toEqual(live);
    });
});

describe('the volatile pairs share a supersedence key\'s latest row, and nothing a shared ordering head keeps', () => {
    it('admits a receipted, ordered, volatile WS send outside any room, whose receipt writes no shared-head row', async () => {
        const volatile = createBrowserALVolatileOutboundStores(SESSION_ID, createDefaultVolatileSessionBudget(), {
            nowMs: Date.now,
            workNowMs: Date.now
        });
        const backend = readSweptBackend(volatile);
        const ws = createOutboundTestRuntimeFor({
            stores: createSharedHeadCarrierStores(SESSION_ID, createMemoryBackend()).ws,
            volatileStores: volatile.wsClient,
            decodePreparedMessage: decodeALOutboundTransportMessage,
            planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const unicast = createOrderedUnicastOutsideRoom('direct-1', 'b');
        const admitted = await ws.enqueueIfAbsent(unicast);
        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect(await volatile.wsClient.admissionStore.hasSentMessageAdmission(unicast.id.msgId)).toBe(true);

        expect(await ws.acceptServerControl(createFirstServerReceipt({ message: unicast, phase: 'admitted', expectedRecipientPeerIds: ['b'] }))).toEqual({
            kind: 'committed'
        });

        // The volatile lane mints no sequence, so no other pair reads a floor or a shared position it would write.
        const keys = backend.peekKeys();
        expect(keys.filter((key) => key.includes(':room-sent-floor:') || key.includes(':sent-position:'))).toEqual([]);
        expect(keys.some((key) => key.includes(':ordering-message:'))).toBe(true);
        await ws.dispose();
    });
});

/** The session's volatile WS unicast to `toPeerId` naming no room, at a sequence it states, receipted by its addressee. */
function createOrderedUnicastOutsideRoom(name: string, toPeerId: string): ALMessage {
    const unicast = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SESSION_ID,
        toPeerId,
        route: newALRoute('direct.position', toPeerId, name),
        typeId: 'direct.position.v1',
        resource: { name },
        options: { ttlMs: 30_000, ack: 'receiver', qos: { durability: { algo: 'volatile' } } }
    });
    return { ...unicast, ordering: { orderingKey: 'direct', seq: 1 } };
}

/** Both carriers' pairs sweep through the one backend; the sweep it ran names it. */
function readSweptBackend(volatile: BrowserALVolatileOutboundStores): InMemoryAdmissionBackend {
    const sweep = vi.spyOn(InMemoryAdmissionBackend.prototype, 'evictExpired');
    volatile.wsClient.evictExpired();
    volatile.rtcOverlay.evictExpired();
    const [wsBackend, rtcBackend] = sweep.mock.contexts;
    expect(rtcBackend).toBe(wsBackend);
    return wsBackend as InMemoryAdmissionBackend;
}

/** The msgIds of `msgIds` that some row of the backend still names, expired or not. */
function readHeldMsgIds(backend: InMemoryAdmissionBackend, msgIds: readonly string[]): readonly string[] {
    const keys = backend.peekKeys();
    return msgIds.filter((msgId) => keys.some((key) => key.includes(msgId)));
}

interface HeldVolatileSend {
    readonly stores: BrowserALVolatileOutboundStores['wsClient'];
    readonly message: ALMessage;
    readonly clock: () => number;
}

/** A volatile send on one carrier's pair that its carrier never takes, so its rows stay until they expire. */
async function admitHeldVolatileSend(input: HeldVolatileSend): Promise<string> {
    const runtime = createOutboundTestRuntimeFor({
        stores: createSharedHeadCarrierStores(SESSION_ID, createMemoryBackend()).ws,
        volatileStores: input.stores,
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID),
        sendPreparedMessage: async () => ({ status: 'not-ready', submissionAttempted: false }),
        nowMs: input.clock,
        workNowMs: input.clock
    });
    const admitted = await runtime.enqueueIfAbsent(input.message);
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await runtime.dispose();
    return input.message.id.msgId;
}

interface VolatileHandOverSession {
    readonly volatile: BrowserALVolatileOutboundStores;
    readonly origin: RtcOriginOverlayFixture;
    readonly ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    /** One unsequenced latest-value room send on the RTC volatile lane, as its next hop b captured it. */
    admitOnRtc(name: string): Promise<ALMessage>;
    /** Ends the RTC leg and admits the copy to the WS client's volatile pair. */
    handOverToWs(message: ALMessage): Promise<void>;
}

function createVolatileHandOverSession(): VolatileHandOverSession {
    const durable = createSharedHeadCarrierStores(SESSION_ID, createMemoryBackend());
    const volatile = createBrowserALVolatileOutboundStores(SESSION_ID, createDefaultVolatileSessionBudget(), {
        nowMs: Date.now,
        workNowMs: Date.now
    });
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b'], 1),
        nextHopPeerIds: ['b'],
        stores: durable.rtc,
        volatileStores: volatile.rtcOverlay
    });
    const ws = createOutboundTestRuntimeFor({
        stores: durable.ws,
        volatileStores: volatile.wsClient,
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
            expect(await volatile.rtcOverlay.admissionStore.hasSentMessageAdmission(admitted.message.id.msgId)).toBe(true);
            sent += 1;
            await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(sent));
            return admitted.message;
        },
        handOverToWs: async (message) => {
            await origin.manager.handOver(message.id.msgId);
            const handedOver = await ws.enqueueIfAbsent(message);
            expect(handedOver.verdict.kind, handedOver.reason).toBe('admitted');
            expect(await volatile.wsClient.admissionStore.hasSentMessageAdmission(message.id.msgId)).toBe(true);
        }
    };
}

function createMemoryBackend(): InMemoryAdmissionBackend {
    return new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
}

/** The session's unsequenced latest-value position on the key `position`, volatile by default. */
function createLatestPosition(name: string): ALMessage {
    return createRoomSend(name, Date.now(), {
        ttlMs: 30_000,
        qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'position' } } }
    });
}

function createRoomSend(
    name: string,
    createdAtEpochMs: number,
    options: Parameters<typeof newALMulticastMessage>[0]['options']
): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs,
            senderId: SESSION_ID,
            route: newALRoute('room.position', ORIGIN_ROOM.groupId, name),
            groupRef: ORIGIN_ROOM,
            typeId: 'room.position.v1',
            resource: { name },
            options
        }
    );
}
