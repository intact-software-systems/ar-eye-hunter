import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_DELIVERY_ADMITTED_STATES } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const NEXT_HOP_PEER_IDS = ['b', 'c', 'd'];

interface HopAcceptanceFixture {
    readonly origin: RtcOriginOverlayFixture;
    readonly wsAdmissions: ALMessage[];
    /** An RTC first leg; `canFallback` is the default `rtc-with-ws-fallback` strategy, false is `rtc` alone. */
    send(message: ALMessage, canFallback: boolean): Promise<RallarMessageHandle>;
}

describe('the hop acceptance a room send\'s RTC leg states on its handle', () => {
    it.each([true, false])(
        'names the open-lane hops accepted and the closed-lane hops refused, handing nothing to WS (fallback: %s)',
        async (canFallback) => {
            const fixture = createHopAcceptanceFixture(['b', 'c']);
            const message = createLiveFrame(`subset-${canFallback}`);

            const handle = await fixture.send(message, canFallback);

            expect(handle.lifecycle().evidence.rtcHopAcceptance).toEqual({
                acceptedPeerIds: ['b', 'c'],
                refusedPeerIds: ['d']
            });
            expect(handle.lifecycle().state).toBe('queued');
            expect(fixture.wsAdmissions).toEqual([]);
        }
    );

    it('names every hop accepted when every lane is open', async () => {
        const fixture = createHopAcceptanceFixture(NEXT_HOP_PEER_IDS);

        const handle = await fixture.send(createLiveFrame('all'), true);

        expect(handle.lifecycle().evidence.rtcHopAcceptance).toEqual({
            acceptedPeerIds: ['b', 'c', 'd'],
            refusedPeerIds: []
        });
        expect(fixture.wsAdmissions).toEqual([]);
    });

    it('states the same shape, every hop refused, on the whole-audience hand-over to WS no open lane causes', async () => {
        const fixture = createHopAcceptanceFixture([]);
        const message = createLiveFrame('none');

        const handle = await fixture.send(message, true);

        expect(handle.lifecycle().evidence.rtcHopAcceptance).toEqual({
            acceptedPeerIds: [],
            refusedPeerIds: ['b', 'c', 'd']
        });
        expect(fixture.wsAdmissions.map((admitted) => admitted.id.msgId)).toEqual([message.id.msgId]);
        expect(fixture.wsAdmissions[0]!.targets).toEqual(message.targets);
        expect(handle.lifecycle().evidence.attempts).toEqual([
            expect.objectContaining({ carrier: 'rtc', outcome: 'unroutable', unroutableReason: 'no-route' })
        ]);
    });

    it('states every hop refused on an RTC leg alone that waits for the first lane to open, and no late settlement', async () => {
        const fixture = createHopAcceptanceFixture([]);

        const handle = await fixture.send(createLiveFrame('alone'), false);

        expect(handle.lifecycle()).toMatchObject({
            state: 'queued',
            lateSettlementCount: 0,
            evidence: { rtcHopAcceptance: { acceptedPeerIds: [], refusedPeerIds: ['b', 'c', 'd'] } }
        });
        expect(fixture.wsAdmissions).toEqual([]);
    });

    it('states the hops before a refusal that ends an RTC leg alone, so they are not a late settlement', async () => {
        const fixture = createHopAcceptanceFixture(['b', 'c']);
        vi.spyOn(fixture.origin.manager, 'enqueueLegIfAbsent').mockImplementation(async (message) => ({
            verdict: { kind: 'refused', reason: 'no-leader', detail: 'no-leader' },
            message,
            entries: [],
            trackedReceiptAlgo: 'none',
            hopAcceptance: { acceptedPeerIds: ['b', 'c'], refusedPeerIds: ['d'] }
        }));

        const handle = await fixture.send(createLiveFrame('refused'), false);

        expect(handle.lifecycle()).toMatchObject({
            state: 'rejected',
            lateSettlementCount: 0,
            evidence: { rtcHopAcceptance: { acceptedPeerIds: ['b', 'c'], refusedPeerIds: ['d'] } }
        });
    });
});

function createHopAcceptanceFixture(readyPeerIds: readonly string[]): HopAcceptanceFixture {
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', ...NEXT_HOP_PEER_IDS], 4),
        nextHopPeerIds: NEXT_HOP_PEER_IDS
    });
    origin.ready.peerIds = readyPeerIds;
    const { context, wsAdmissions } = createHopAcceptanceAdmissions(origin);
    const deliveries = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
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
    feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readRoomSessions: () => [],
        readPublicationPermissions: () => undefined
    });
    return {
        origin,
        wsAdmissions,
        send: async (message, canFallback) => {
            const handle = deliveries.open({ message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
            dispatch.send({
                requestedConfiguration: undefined,
                rtcCapture: { status: 'unavailable', reason: 'absent' },
                context,
                carrier: 'rtc',
                message,
                canFallback,
                purpose: undefined,
                admittedCopy: false,
                payloadIssues: [],
                access: 'members',
                onStorageUnavailable: 'refuse',
                publication: undefined
            });
            await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            return handle;
        }
    };
}

interface HopAcceptanceAdmissions {
    readonly context: ApiMiddleware;
    readonly wsAdmissions: ALMessage[];
}

/** Real RTC overlay admission and a WS queue recording the envelopes handed over. */
function createHopAcceptanceAdmissions(origin: RtcOriginOverlayFixture): HopAcceptanceAdmissions {
    const wsAdmissions: ALMessage[] = [];
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: 'a' },
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: (message, carrierGap) => origin.manager.enqueueLegIfAbsent(message, carrierGap)
            },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: async (message): Promise<ALOutboundEnqueueResult> => {
                    wsAdmissions.push(message);
                    return {
                        verdict: { kind: 'admitted', durable: false, queuedAttempts: 1 },
                        message,
                        entries: [],
                        trackedReceiptAlgo: 'none'
                    };
                }
            }
        }
    });
    return { context, wsAdmissions };
}

/** A best-effort latest-wins frame from the origin `a`, as a live channel sends it. */
function createLiveFrame(resourceId: string): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'room.position', resourceId, contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'position.frame.v1',
            resource: { resourceId },
            options: { reliability: 'best-effort', ack: 'none', ttlMs: 1_000 }
        }
    );
}
