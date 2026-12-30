import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_DELIVERY_ADMITTED_STATES } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RtcCarrierGapAdmission } from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    describe,
    expect,
    it
} from 'vitest';

import { toAcceptedLayout, toPromotedLayout } from '../../shared/multicast/rtc-layout-mesh-fixture.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    readCopies,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from '../../shared/multicast/rtc-relay-overlay-fixture.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

type CarrierGap = 'no room snapshot' | 'room halted' | 'no accepted layout';
type Durability = 'volatile' | 'local-outbox';

type EnqueueRtcLeg = (message: ALMessage, carrierGap: RtcCarrierGapAdmission) => Promise<ALOutboundEnqueueResult>;

interface DispatchFixture {
    readonly wsAdmissions: ALMessage[];
    /** An RTC first leg; `canFallback` is the default `rtc-with-ws-fallback` strategy, false is `rtc` alone. */
    send(message: ALMessage, canFallback: boolean): Promise<RallarMessageHandle>;
}

interface CarrierGapFixture extends DispatchFixture {
    readonly origin: RtcOriginOverlayFixture;
}

interface PageBetweenLayouts {
    readonly page: RtcRelayOverlayFixture;
    readonly dispatch: DispatchFixture;
}

describe('a room send while the layout its room names has not arrived', () => {
    it('goes out on rtc alone over the replaced layout, and its handle reads as an ordinary send\'s', async () => {
        const { page, dispatch } = createPageBetweenLayouts();
        const message = createRoomCommand('replaced-layout', 'volatile');

        const handle = await dispatch.send(message, false);

        expect(handle.lifecycle()).toMatchObject({ state: 'queued', evidence: { failure: undefined, attempts: [] } });
        expect(readCopies(await page.readSent('b'), message)).toBe(1);
        expect(dispatch.wsAdmissions).toEqual([]);
    });

    it.each(['volatile', 'local-outbox'] as const)('goes to WS at once with a fallback (%s), and nothing goes out on RTC', async (durability) => {
        const { page, dispatch } = createPageBetweenLayouts();
        const message = createRoomCommand(`fallback-${durability}`, durability);

        const handle = await dispatch.send(message, true);

        expect(dispatch.wsAdmissions.map((admitted) => admitted.id.msgId)).toEqual([message.id.msgId]);
        expect(handle.lifecycle().evidence.attempts).toEqual([
            expect.objectContaining({ carrier: 'rtc', outcome: 'unroutable', unroutableReason: 'no-route' })
        ]);
        expect(readCopies(await page.readSent('b'), message)).toBe(0);
    });
});

describe('a room send whose RTC carrier is in a gap at admission', () => {
    it.each(
        [
            ['no room snapshot', 'volatile'],
            ['no room snapshot', 'local-outbox'],
            ['room halted', 'volatile'],
            ['room halted', 'local-outbox'],
            ['no accepted layout', 'volatile'],
            ['no accepted layout', 'local-outbox']
        ] as const
    )(
        'hands a default rtc-with-ws-fallback send over to WS at once with %s (%s)',
        async (gap, durability) => {
            const fixture = createCarrierGapFixture(gap);
            const message = createRoomCommand(`hand-over-${gap}-${durability}`, durability);

            const handle = await fixture.send(message, true);

            expect(fixture.wsAdmissions.map((admitted) => admitted.id.msgId)).toEqual([
                message.id.msgId
            ]);
            expect(handle.lifecycle().state).toBe('queued');
            expect(handle.lifecycle().evidence.attempts).toEqual([
                expect.objectContaining({
                    carrier: 'rtc',
                    outcome: 'unroutable',
                    unroutableReason: 'no-route'
                })
            ]);
            expect(await fixture.origin.resources.workQueue.getAllKeys()).toEqual([]);
        }
    );

    it.each(['no room snapshot', 'room halted', 'no accepted layout'] as const)(
        'keeps an rtc-only durable send on RTC with %s, handing nothing to WS',
        async (gap) => {
            const fixture = createCarrierGapFixture(gap);
            const message = createRoomCommand(`hold-${gap}`, 'local-outbox');

            const handle = await fixture.send(message, false);

            expect(fixture.wsAdmissions).toEqual([]);
            expect(handle.lifecycle()).toMatchObject({
                state: 'accepted',
                evidence: { admittedDurable: true }
            });
            expect(await fixture.origin.resources.workQueue.getAllKeys()).not.toEqual([]);
        }
    );
});

function createCarrierGapFixture(gap: CarrierGap): CarrierGapFixture {
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'c'], 4),
        nextHopPeerIds: ['b', 'c']
    });
    const snapshot = toGapSnapshot(gap);
    if (snapshot === undefined) {
        origin.groups.delete('room');
    }
    else {
        origin.groups.accept('room', snapshot);
    }
    return { origin, ...createDispatchFixture((message, carrierGap) => origin.manager.enqueueLegIfAbsent(message, carrierGap)) };
}

/** The page `a` once a snapshot named a layout that has not arrived, with its lanes to `b` and `c` open. */
function createPageBetweenLayouts(): PageBetweenLayouts {
    const snapshot = createOriginSnapshot(['a', 'b', 'c'], 4);
    const page = createRtcRelayOverlayFixture({
        selfPeerId: 'a',
        snapshot,
        neighbourPeerIds: ['b', 'c'],
        overlayIds: [toScopedOverlayId(ORIGIN_ROOM)]
    });
    page.acceptSnapshotBeforeLayout(toAcceptedLayout(snapshot, toPromotedLayout({ a: ['b'], b: ['a', 'c'], c: ['b'] }), 'a').snapshot);
    return { page, dispatch: createDispatchFixture((message, carrierGap) => page.enqueue(message, carrierGap)) };
}

/** The browser's own dispatch and delivery registry over `enqueueRtcLeg`. */
function createDispatchFixture(enqueueRtcLeg: EnqueueRtcLeg): DispatchFixture {
    const { context, wsAdmissions } = createCarrierGapAdmissions(enqueueRtcLeg);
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
        wsAdmissions,
        send: async (message, canFallback) => {
            const handle = deliveries.open({ message: message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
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

interface CarrierGapAdmissions {
    readonly context: ApiMiddleware;
    readonly wsAdmissions: ALMessage[];
}

/** Real RTC overlay admission and a WS queue recording the envelopes handed over. */
function createCarrierGapAdmissions(enqueueRtcLeg: EnqueueRtcLeg): CarrierGapAdmissions {
    const wsAdmissions: ALMessage[] = [];
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: 'a' },
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: enqueueRtcLeg
            },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: async (message): Promise<ALOutboundEnqueueResult> => {
                    wsAdmissions.push(message);
                    return {
                        verdict: { kind: 'admitted', durable: false, queuedAttempts: 1 },
                        message,
                        entries: [],
                        trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
                    };
                }
            }
        }
    });
    return { context, wsAdmissions };
}

function toGapSnapshot(gap: CarrierGap): GroupSnapshot | undefined {
    const snapshot = createOriginSnapshot(['a', 'b', 'c'], 4);
    switch (gap) {
        case 'no room snapshot':
            return undefined;
        case 'room halted':
            return { ...snapshot, group: { ...snapshot.group, transportState: 'halted' } };
        case 'no accepted layout':
            return { ...snapshot, group: { ...snapshot.group, acceptedLayoutIdentity: null } };
    }
}

function createRoomCommand(resourceId: string, durability: Durability): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'room.command', resourceId, contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'room.command.v1',
            resource: { action: 'ready' },
            options: {
                reliability: 'at-least-once',
                ack: 'receiver',
                ttlMs: 30_000,
                qos: { durability: { algo: durability } }
            }
        }
    );
}
