import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { AL_EDGE_COPY_TYPE_ID } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { createRoomSend, EdgeRoom } from '../../shared/alm/edge-delivery/edge-delivery-room-fixture.ts';
import { createOriginSnapshot, toOriginSnapshotAfterLeave } from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

/** `a` reaches `d` and `e` over the relay `b` alone. */
const TREE = { a: ['b', 'c'], b: ['a', 'd', 'e'], c: ['a'], d: ['b'], e: ['b'] };

describe('a room message over RTC with the server as its fallback, whose two ends own the RTC delivery', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('goes to the server over %s once its time is over, for those alone who did not confirm', async (_name, sendingSessionIds) => {
        const page = createSendingPage(sendingSessionIds);
        page.room.loses = ({ toPeerId, message }) => (toPeerId === 'd' || toPeerId === 'e') && message.id.senderId === 'a';
        const message = createRoomSend('a', 'hello', 'receiver');
        const handle = page.send(message);
        await page.room.run(200);
        page.leave('e');
        expect(page.wsMessages).toEqual([]);

        await page.room.run(10_000, 100);

        expect(page.wsMessages.map(({ id }) => id.msgId)).toEqual([message.id.msgId]);
        expect(resolveALFrozenMulticastAudience(page.wsMessages[0]!.targets)?.recipientPeerIds).toEqual(['d', 'e']);
        expect(handle.lifecycle()).toMatchObject({
            evidence: { carrierFallback: { from: 'rtc', to: 'ws', reason: 'receipt-exhausted' } }
        });
        expect(['failed', 'acknowledged']).not.toContain(handle.lifecycle().state);

        const copies = page.room.carried.length;
        await page.room.run(3_000, 100);
        expect(page.room.carried.slice(copies).filter(({ message: frame }) => frame.payload.typeId === AL_EDGE_COPY_TYPE_ID)).toEqual([]);
    });
});

/** The page `a` of a real RTC room, with its real dispatch, registry and fallback, and a server that takes what it is given. */
function createSendingPage(sendingSessionIds: readonly string[] | undefined) {
    const wsMessages: ALMessage[] = [];
    const feed = new BrowserDeliverySettlements();
    const rtcSettlements = new SynchronousNotifications<ALDeliverySettlement>((error) => {
        throw error;
    });
    const room = new EdgeRoom({
        layout: TREE,
        sendingSessionIds,
        onSettlement: (sessionId, settlement) => {
            if (sessionId === 'a') {
                rtcSettlements.publishLatest(settlement);
            }
        }
    });
    let snapshot = createOriginSnapshot(Object.keys(TREE), 4);
    const admitToServer = async (message: ALMessage) => {
        wsMessages.push(message);
        return {
            verdict: { kind: 'admitted', durable: false, queuedAttempts: 1 },
            message,
            entries: [],
            trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
        } as const;
    };
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: 'a' },
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: async (message, carrierGap) => await room.page('a').enqueue(message, carrierGap),
                handOverOutbox: async (msgId) => await room.page('a').handOver(msgId)
            },
            webSocketQueueBox: { enqueueOutboxIfAbsent: admitToServer, enqueueHandedOverIfAbsent: admitToServer }
        }
    });
    const deliveries = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, {
        deliverySettlements: feed,
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    const epoch = feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    rtcSettlements.subscribe((settlement) => epoch.settlements.rtc(settlement));
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readRoomSessions: () => snapshot.activeSessions,
        readPublicationPermissions: () => undefined
    });
    return {
        room,
        wsMessages,
        leave: (sessionId: string) => {
            snapshot = toOriginSnapshotAfterLeave(snapshot, sessionId);
            room.page('a').acceptSnapshot(snapshot);
        },
        send: (message: ALMessage) => {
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
        }
    };
}
