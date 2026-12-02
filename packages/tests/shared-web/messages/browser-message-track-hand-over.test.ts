import '../../setup-browser-indexeddb.ts';

import { describe, expect, it, vi } from 'vitest';

import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { computeALOrderingObservation, type ALOrderingAcceptance } from '@shared/alm/compute-al-ordering-observation.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toWsQueueBoxServerRecipientCopy } from '@shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-recipient-copy.ts';

import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { createInboundTestRuntime, createInboundTestStores } from '../../shared/alm/inbound-runtime-test-fixture.ts';
import {
    createOutboundTestRuntimeFor,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner
} from '../../shared/alm/outbound-runtime-test-fixture.ts';
import { NO_RTC_GRANTED_TOPICS } from '../../shared/multicast/rtc-granted-topic-reader-fixtures.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

/** The browser session both carriers send for. */
const SESSION_ID = 'a';

/** One message's leg as the WS pair admitted it, and whether it came as a hand-over. */
interface WsAdmission {
    readonly entry: 'send' | 'hand-over';
    readonly message: ALMessage;
}

interface TrackSession {
    /** Every WS admission in the order the WS pair committed it. */
    readonly wsAdmissions: WsAdmission[];
    /** The msgIds the RTC owner was told to hand over, in order. */
    readonly rtcHandedOver: string[];
    /** The RTC frames recipient b's next hop captured. */
    readonly rtcFrames: () => readonly ALMessage[];
    /** Sends one `rtc-with-ws-fallback` room send on the `chat` track; `refusedOnRtc` takes RTC's `no-route`. */
    send(name: string, refusedOnRtc?: boolean): RallarMessageHandle;
    /** States one settlement of the RTC leg, as the RTC owner would. */
    settle(settlement: ALDeliverySettlement): void;
}

/**
 * The production dispatch and registry over the real RTC origin and WS pair of one session, minting on one head per
 * track: RTC admits a room send unless the test names it refused, which mints nothing.
 */
function createTrackSession(): TrackSession {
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
    const wsAdmissions: WsAdmission[] = [];
    const rtcHandedOver: string[] = [];
    const refused = new Set<string>();
    const admitOnWs = async (message: ALMessage, entry: WsAdmission['entry']): Promise<ALOutboundEnqueueResult> => {
        const result = await ws.enqueueIfAbsent(message);
        wsAdmissions.push({ entry, message: result.message });
        return result;
    };
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: SESSION_ID, clientId: SESSION_ID },
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: async (message, carrierGap) =>
                    refused.has(message.id.msgId)
                        ? {
                            verdict: { kind: 'unroutable', reason: 'no-route', detail: 'No RTC route.' },
                            message,
                            entries: [],
                            trackedReceiptAlgo: 'none'
                        }
                        : await origin.manager.enqueueLegIfAbsent(message, carrierGap),
                handOverOutbox: async (msgId) => {
                    rtcHandedOver.push(msgId);
                    await origin.manager.handOver(msgId);
                }
            },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: async (message) => await admitOnWs(message, 'send'),
                enqueueHandedOverIfAbsent: async (message) => {
                    handedOver.add(message.id.msgId);
                    return await admitOnWs(message, 'hand-over');
                }
            }
        }
    });
    const deliveries = new BrowserRallarDeliveryRegistry({
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, {
        deliverySettlements: feed,
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    const epoch = feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readPublicationPermissions: () => undefined,
        grantedTopics: NO_RTC_GRANTED_TOPICS
    });
    return {
        wsAdmissions,
        rtcHandedOver,
        rtcFrames: () => origin.channels.b!.sent,
        send: (name, refusedOnRtc = false) => {
            const message = createRoomMulticast(name);
            if (refusedOnRtc) {
                refused.add(message.id.msgId);
            }
            const handle = deliveries.open({ message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
            dispatch.send({
                requestedConfiguration: undefined,
                rtcCapture: { status: 'unavailable', reason: 'absent' },
                context,
                carrier: 'rtc',
                message,
                canFallback: true,
                admittedCopy: false,
                payloadIssues: [],
                access: 'members',
                onStorageUnavailable: 'refuse',
                publication: undefined
            });
            return handle;
        },
        settle: (settlement) => epoch.settlements[settlement.carrier](settlement)
    };
}

/** The RTC room multicast of the session on the `chat` track, asking its outbound for the sequence. */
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

/** The RTC owner's end of the leg's not-yet-in-sync budget: a declared hand-over trigger (D56). */
function toNotYetInSyncExhausted(handle: RallarMessageHandle): ALDeliverySettlement {
    return {
        kind: 'not-yet-in-sync-exhausted',
        msgId: handle.msgId,
        carrier: 'rtc',
        atMs: Date.now(),
        detail: 'The not-yet-in-sync retry budget of 3 ran out.',
        traceId: handle.lifecycle().traceId ?? 'trace-track-hand-over'
    };
}

/** The handle once its first leg is admitted on some carrier. */
async function waitForLeg(handle: RallarMessageHandle): Promise<void> {
    await vi.waitFor(() => expect(handle.lifecycle().state).not.toBe('submitted'));
}

/** The WS pair's admitted sequences of the track, in commit order, with their entry. */
function toAdmittedSeqs(session: TrackSession): readonly string[] {
    return session.wsAdmissions.map(({ entry, message }) => `${entry}:${message.ordering?.seq}`);
}

/** The WS server's gate on the origin's track, from an instance that holds no position on it, copy by copy. */
function observeAtServer(copies: readonly ALMessage[]): readonly ALOrderingAcceptance[] {
    const acceptances: ALOrderingAcceptance[] = [];
    let snapshot: ALOrderingAcceptance['nextSnapshot'];
    for (const msg of copies) {
        const acceptance = computeALOrderingObservation({
            msg,
            snapshot,
            nowMs: Date.now(),
            trackTtlMs: 60_000,
            apply: true,
            role: 'recipient',
            observer: 'every-track',
            selfPeerId: 'server',
            bufferedPriorSeqs: {},
            evictedTrack: false,
            latestWins: false,
            repairsGaps: true
        });
        acceptances.push(acceptance);
        snapshot = acceptance.nextSnapshot ?? snapshot;
    }
    return acceptances;
}

/** What the server's in-order walk of the WS copies reads, and the prior its copy of the last one names for b. */
function toServerOutcome(session: TrackSession): Readonly<{ statuses: readonly string[]; lastPriorForB: number; }> {
    const copies = session.wsAdmissions.map(({ message }) => message);
    const statuses = observeAtServer(copies).map(({ observation }) => `${observation.status}:${observation.seq}`);
    const last = copies.at(-1)!;
    const lastSeq = last.ordering!.seq!;
    const sentPositions = { b: lastSeq - 1, c: lastSeq - 1, d: lastSeq - 1 };
    const copy = toWsQueueBoxServerRecipientCopy({ message: last, recipientPeerId: 'b', sentPositions });
    return { statuses, lastPriorForB: copy.right!.ordering!.priorSeqByRecipient!['b'] ?? lastSeq - 1 };
}

describe('a track\'s sequences reach the WS pair in ascending order (ruling 9)', () => {
    it('hands over a lower sequence still live on RTC before an admission-time fallback mints the next one', async () => {
        const session = createTrackSession();
        await waitForLeg(session.send('fallback-1', true));
        const second = session.send('rtc-2');
        await waitForLeg(second);

        const third = session.send('fallback-3', true);
        await waitForLeg(third);

        expect(toAdmittedSeqs(session)).toEqual(['send:1', 'hand-over:2', 'send:3']);
        expect(session.rtcHandedOver).toEqual([second.msgId]);
        // The lower send keeps its msgId and handle; its hand-over names the track it followed.
        expect(session.wsAdmissions[1]!.message.id.msgId).toBe(second.msgId);
        expect(second.lifecycle().evidence.carrierFallback).toMatchObject({ from: 'rtc', to: 'ws', reason: 'track-order' });
        expect(third.lifecycle().evidence.carrierFallback).toBeUndefined();
        expect(toServerOutcome(session)).toEqual({
            statuses: ['entered:1', 'in-order:2', 'in-order:3'],
            lastPriorForB: 2
        });
    });

    it('hands over a lower sequence still live on RTC before a higher one that hands over first', async () => {
        const session = createTrackSession();
        await waitForLeg(session.send('fallback-1', true));
        const second = session.send('rtc-2');
        await waitForLeg(second);
        const third = session.send('rtc-3');
        await waitForLeg(third);

        session.settle(toNotYetInSyncExhausted(third));
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(3));
        session.settle(toNotYetInSyncExhausted(second));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(toAdmittedSeqs(session)).toEqual(['send:1', 'hand-over:2', 'hand-over:3']);
        expect(session.rtcHandedOver).toEqual([second.msgId, third.msgId]);
        expect(second.lifecycle().evidence.carrierFallback).toMatchObject({ reason: 'track-order' });
        expect(third.lifecycle().evidence.carrierFallback).toMatchObject({ reason: 'not-yet-in-sync-exhausted' });
        expect(toServerOutcome(session)).toEqual({
            statuses: ['entered:1', 'in-order:2', 'in-order:3'],
            lastPriorForB: 2
        });
    });

    it('admits racing hand-overs of one track once each, in ascending order', async () => {
        const session = createTrackSession();
        const handles = ['rtc-1', 'rtc-2', 'rtc-3'].map((name) => session.send(name));
        await Promise.all(handles.map(waitForLeg));

        session.settle(toNotYetInSyncExhausted(handles[2]!));
        session.settle(toNotYetInSyncExhausted(handles[0]!));
        session.settle(toNotYetInSyncExhausted(handles[1]!));
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(3));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'hand-over:2', 'hand-over:3']);
    });

    it('admits a fresh fallback after a hand-over of its track that started before it', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);

        session.settle(toNotYetInSyncExhausted(first));
        const second = session.send('fallback-2', true);
        await waitForLeg(second);
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(2));

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'send:2']);
    });

    it('orders a fresh fallback racing a hand-over, and an RTC admission racing a fresh fallback', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);

        session.settle(toNotYetInSyncExhausted(first));
        const second = session.send('rtc-2');
        const third = session.send('fallback-3', true);
        await Promise.all([second, third].map(waitForLeg));
        await vi.waitFor(() => expect(session.wsAdmissions).toHaveLength(3));

        expect(toAdmittedSeqs(session)).toEqual(['hand-over:1', 'hand-over:2', 'send:3']);
        expect(second.lifecycle().evidence.carrierFallback).toMatchObject({ reason: 'track-order' });
    });

    it('lets a recipient that took the lower sequence over RTC drop its WS copy as a duplicate by msgId', async () => {
        const session = createTrackSession();
        const first = session.send('rtc-1');
        await waitForLeg(first);
        await vi.waitFor(() => expect(session.rtcFrames()).toHaveLength(1));
        await waitForLeg(session.send('fallback-2', true));
        const [handedOver] = session.wsAdmissions;
        expect(handedOver?.message.id.msgId).toBe(first.msgId);

        const serverCopy = toWsQueueBoxServerRecipientCopy({
            message: handedOver!.message,
            recipientPeerId: 'b',
            sentPositions: { b: 0 }
        }).right!;
        const recipient = createInboundTestRuntime({
            carrier: 'rtc',
            stores: createInboundTestStores({
                namespace: 'track-hand-over-recipient-b',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            effectWorkerId: 'recipient-b',
            selfPeerId: 'b'
        });
        await recipient.runtime.ready();
        const arrivals: readonly [ALMessage, ALInboundMessageRuntime.Source][] = [
            [session.rtcFrames()[0]!, { kind: 'rtc-peer', peerId: SESSION_ID }],
            [serverCopy, { kind: 'trusted-server' }]
        ];
        const answers = [];
        for (const [message, source] of arrivals) {
            answers.push((await recipient.runtime.admitIncomingMessage(message, source)).right?.kind);
        }

        expect(answers[1]).toBe('duplicate');
    });
});
