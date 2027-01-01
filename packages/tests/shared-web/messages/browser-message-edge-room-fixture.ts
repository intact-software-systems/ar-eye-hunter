import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryAdmissionVerdict, ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { EdgeRoom, type EdgeRoomReload } from '../../shared/alm/edge-delivery/edge-delivery-room-fixture.ts';
import { createOriginSnapshot, toOriginSnapshotAfterLeave } from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

/** `a` reaches `d` and `e` over the relay `b` alone. */
export const SENDING_PAGE_TREE = { a: ['b', 'c'], b: ['a', 'd', 'e'], c: ['a'], d: ['b'], e: ['b'] };

export interface SendingPageInput {
    /** Empty for a room whose pages all send today's way. */
    readonly sendingSessionIds: readonly string[] | undefined;
    readonly savedSendsDbName?: string;
    /** What the server does with a message it took; absent, nothing. */
    readonly onServerMessage?: (message: ALMessage) => void;
    /** What the carrier to the server answers each message; absent, it takes it. */
    readonly serverVerdict?: ALDeliveryAdmissionVerdict;
}

export interface SendingPage {
    readonly room: EdgeRoom;
    /** The messages that went to the server, in order. */
    readonly wsMessages: readonly ALMessage[];
    /** What the browser pages of `a` stated of the sends they resumed. */
    readonly diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[];
    leave(sessionId: string): void;
    send(message: ALMessage): RallarMessageHandle;
    /** `a` goes, and comes back with a browser page that remembers nothing and resumes what was saved. */
    reload(reload?: Omit<EdgeRoomReload, 'watch'>): Promise<void>;
    /** The connection of `a` ends and the same page connects again, so its handles live on. */
    reconnect(): Promise<void>;
}

/** The page `a` of a real RTC room, with its real dispatch, registry and fallback, and a server that takes what it is given. */
export function createSendingPage(input: SendingPageInput): SendingPage {
    const wsMessages: ALMessage[] = [];
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const rtcSettlements = new SynchronousNotifications<ALDeliverySettlement>((error) => {
        throw error;
    });
    const room = new EdgeRoom({
        layout: SENDING_PAGE_TREE,
        sendingSessionIds: input.sendingSessionIds,
        savedSendsDbName: input.savedSendsDbName,
        onSettlement: (sessionId, settlement) => {
            if (sessionId === 'a') {
                rtcSettlements.publishLatest(settlement);
            }
        }
    });
    const roomState = { snapshot: createOriginSnapshot(Object.keys(SENDING_PAGE_TREE), 4) };
    const admitToServer = async (message: ALMessage) => {
        wsMessages.push(message);
        input.onServerMessage?.(message);
        return {
            verdict: input.serverVerdict ?? { kind: 'admitted', durable: false, queuedAttempts: 1 },
            message,
            entries: [],
            trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
        } as const;
    };
    const createContext = (reload: EdgeRoomReload) =>
        createDefaultApiMiddlewareTestDouble({
            session: { sessionId: 'a' },
            middleware: {
                outboundDiagnostics: (event) => diagnostics.push(event),
                rtcRxStreamer: {
                    enqueueOutboxIfAbsent: async (message, carrierGap) => await room.page('a').enqueue(message, carrierGap),
                    handOverOutbox: async (msgId) => await room.page('a').handOver(msgId),
                    watchResumedFallbacks: async (watch) => await room.reload('a', { ...reload, watch })
                },
                webSocketQueueBox: { enqueueOutboxIfAbsent: admitToServer, enqueueHandedOverIfAbsent: admitToServer }
            }
        });
    const openBrowserPage = () => createBrowserPage(rtcSettlements, () => roomState.snapshot.activeSessions);
    let page = openBrowserPage();
    page.connect(createContext({}));
    return {
        room,
        wsMessages,
        diagnostics,
        leave: (sessionId) => {
            roomState.snapshot = toOriginSnapshotAfterLeave(roomState.snapshot, sessionId);
            room.page('a').acceptSnapshot(roomState.snapshot);
        },
        send: (message) => page.send(message),
        reload: async (reload = {}) => {
            page.disconnect();
            page = openBrowserPage();
            await page.connect(createContext(reload)).resume();
        },
        reconnect: async () => {
            page.disconnect();
            await page.connect(createContext({})).resume();
        }
    };
}

/** What one page life of `a` keeps in memory of its sends. */
function createBrowserPage(
    rtcSettlements: SynchronousNotifications<ALDeliverySettlement>,
    readRoomSessions: BrowserRallarMessageDispatch.Input['readRoomSessions']
) {
    type Context = ReturnType<typeof createDefaultApiMiddlewareTestDouble>;
    const connected: { context: Context | undefined; subscription: { unsubscribe(): void; } | undefined; } = { context: undefined, subscription: undefined };
    const feed = new BrowserDeliverySettlements();
    const deliveries = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, {
        deliverySettlements: feed,
        readMiddleware: () => connected.context,
        readRtcCaptureReceipt: () => undefined
    }, () => connected.context?.session);
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readRoomSessions,
        readPublicationPermissions: () => undefined
    });
    return {
        connect: (context: Context) => {
            connected.context = context;
            sessionDeliveries.beginSession(context.session);
            const epoch = feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
            connected.subscription = rtcSettlements.subscribe((settlement) => epoch.settlements.rtc(settlement));
            return { resume: async () => await dispatch.watchResumedLegs(context) };
        },
        disconnect: () => connected.subscription?.unsubscribe(),
        send: (message: ALMessage): RallarMessageHandle => {
            const handle = deliveries.open({ message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
            dispatch.send({
                requestedConfiguration: undefined,
                rtcCapture: { status: 'unavailable', reason: 'absent' },
                context: connected.context!,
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
