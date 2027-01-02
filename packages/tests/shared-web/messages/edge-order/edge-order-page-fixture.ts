import { vi } from 'vitest';

import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessagesController } from '@shared-web/browser/messages/browser-rallar-messages-controller.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarRoomMessageChannelDefinition } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import { BrowserChannelRecoveryOwners } from '@shared-web/browser/messages/tab-inbound/browser-channel-recovery-owners.ts';
import { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import { BrowserTopicSubscriptions } from '@shared-web/browser/messages/topic-subscription/browser-topic-subscriptions.ts';
import type { BrowserWebSocketInboxSubscriber } from '@shared-web/browser/websocket/browser-websocket-inbox.ts';
import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALPrincipalBroadcastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALNoneKeptReport } from '@shared/al-contracts/none-kept/read-al-none-kept-report.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { createDefaultApiMiddlewareTestDouble } from '../../api-middleware-test-double.ts';
import { createDefaultBrowserServerClockFixture } from '../../connection/browser-server-clock-fixture.ts';
import { toQueuedMessageAdmission } from '../browser-message-sender-fixture.ts';

export const EDGE_ORDER_TEST_ROOM: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

/** The one recipient an acknowledgement in these tests names: who it is does not matter to the order. */
const RECIPIENT_PEER_ID = 'recipient-session';

export interface EdgeOrderTestMove {
    readonly n: number;
}

/** The edge-ordered room channel the two-page tests send and receive on. */
export const EDGE_ORDER_TEST_MOVES: RallarRoomMessageChannelDefinition = {
    roomRef: EDGE_ORDER_TEST_ROOM,
    topicId: 'room.moves',
    typeId: 'game.move',
    purpose: 'command',
    access: 'members',
    order: 'edge'
};

/** The one topic the server in these tests declares granted. */
const GRANTED_TOPIC_ID = 'room.granted-moves';

/**
 * The edge-ordered channel on the granted topic, which only granted principals publish on and only an elected session
 * receives.
 */
export const EDGE_ORDER_TEST_GRANTED_MOVES: RallarRoomMessageChannelDefinition = {
    ...EDGE_ORDER_TEST_MOVES,
    topicId: GRANTED_TOPIC_ID,
    access: 'granted'
};

/**
 * One browser page's messaging stack over a middleware double. What the page hands a carrier is recorded, in
 * admission order, for a test to carry to another page in whatever order its case needs.
 */
export interface EdgeOrderPage {
    readonly messages: RallarMessagesOperations;
    readonly sent: Readonly<Record<ALDeliveryCarrier, ALMessage[]>>;
    readonly diagnostics: ALInboundRuntimeDiagnosticsEvent[];
    /** An arrival at this page over one carrier, as its inbound runtime hands an admitted message over. */
    deliver(carrier: ALDeliveryCarrier, message: ALMessage): Promise<void>;
    /**
     * Every recipient's receipt for a message this page sent reaches it: its handle reads `acknowledged`. A recipient
     * acknowledges when it admits a message, so a test can say this before it delivers the message to that page.
     */
    acknowledge(carrier: ALDeliveryCarrier, message: ALMessage): void;
    /** The server hands this page a receiver's `none-kept` report over its socket. */
    hearNoneKept(report: ALNoneKeptReport): void;
    /** The carrier settles a message this page sent `superseded`: a newer one replaced it before it left. */
    supersede(carrier: ALDeliveryCarrier, message: ALMessage): void;
    /** The connect goes away: what the lifecycle composition runs at detach, then the end of the connect's clock. */
    detach(): void;
    /** The connect's server clock ends: every read of it throws from here on. */
    endClock(): Promise<void>;
    /** A new connect: its server clock is the one the page reads from here on. */
    reconnect(): void;
    /** A refresh moves the connect's server clock estimate by `byMs` against the page's own clock. */
    stepServerClock(byMs: number): void;
    /** Runs `run` right after the page's next read of its own clock, before what read it goes on. */
    afterNextOwnClockRead(run: () => void): void;
    /** Each call to connect waits for the next resolver a test queued here; with none queued it resolves at once. */
    readonly heldConnects: Array<Promise<void>>;
    /** The page's current room, none until a test sets one; a test may change it while a connect is held. */
    readonly currentRoom: { ref: GroupRef | undefined; };
    /** The page's default room, none until a test sets one; a test may change it while a connect is held. */
    readonly defaultRoom: { ref: string | GroupRef | undefined; };
    /** Room ids the page cannot yet resolve to a reference; a test may change them while a connect is held. */
    readonly unresolvedRoomIds: Set<string>;
}

export interface EdgeOrderPageInput {
    readonly sessionId: string;
    readonly maxPayloadBytes?: number;
    /** The engine a live channel's values are paced on; a page that sends none needs none. */
    readonly queueEngine?: InboxOutboxEngine;
}

export function createEdgeOrderPage(input: EdgeOrderPageInput): EdgeOrderPage {
    const sent: Record<ALDeliveryCarrier, ALMessage[]> = { ws: [], rtc: [] };
    const admit = (carrier: ALDeliveryCarrier) => async (message: ALMessage) => {
        sent[carrier].push(message);
        return await Promise.resolve(toQueuedMessageAdmission(message));
    };
    const serverClock = { offsetMs: 0 };
    const readServerClockMs = () => Date.now() + serverClock.offsetMs;
    const connect = { clock: createDefaultBrowserServerClockFixture(readServerClockMs) };
    const serverTime: BrowserServerClockSession.Port = {
        get signal() {
            return connect.clock.signal;
        },
        readWindow: () => connect.clock.readWindow(),
        readWorkEpochMs: () => connect.clock.readWorkEpochMs(),
        close: async (reason) => await connect.clock.close(reason)
    };
    let hearNoneKept: ((report: ALNoneKeptReport) => void) | undefined;
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: input.sessionId },
        serverTime,
        middleware: {
            ...(input.queueEngine === undefined ? {} : { qboxEngine: input.queueEngine }),
            rtcRxStreamer: { enqueueOutboxIfAbsent: admit('rtc') },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: admit('ws'),
                sendLive: (message) => {
                    sent.ws.push(message);
                    return 'sent';
                }
            },
            wsTopicPolicy: {
                topics: [{ topicId: GRANTED_TOPIC_ID, participation: 'granted', fanout: 'outbox' }]
            }
        }
    });
    const { webSocketQueueBox } = context.middleware;
    webSocketQueueBox.onNoneKeptDo = (listener) => {
        hearNoneKept = listener;
        return webSocketQueueBox;
    };
    const rtcCallbacks = new Map<string, Parameters<typeof context.middleware.rtcRxStreamer.onInboxMessageDo>[1]>();
    vi.mocked(context.middleware.rtcRxStreamer.onInboxMessageDo).mockImplementation((typeId, callback) => {
        rtcCallbacks.set(typeId, callback);
        return context.middleware.rtcRxStreamer;
    });
    const wsSubscribers = new Map<string, BrowserWebSocketInboxSubscriber>();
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
    const settlementEpoch = feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const diagnostics: ALInboundRuntimeDiagnosticsEvent[] = [];
    const heldConnects: Array<Promise<void>> = [];
    const currentRoom: EdgeOrderPage['currentRoom'] = { ref: undefined };
    const defaultRoom: EdgeOrderPage['defaultRoom'] = { ref: undefined };
    const unresolvedRoomIds = new Set<string>();
    const afterOwnClockReads: Array<() => void> = [];
    const controller = new BrowserRallarMessagesController({
        handOvers: new BrowserMessageHandOvers(),
        orderingTrackBreaks: new SynchronousNotifications<ALInboundOrderingSkip>(() => undefined),
        creation: {
            createUnicast: newALUnicastMessage,
            createMulticast: newALMulticastMessage,
            createBroadcast: newALBroadcastMessage,
            createPrincipalBroadcast: newALPrincipalBroadcastMessage
        },
        deliveries,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        timers: createDefaultTimers(),
        // The page's own clock is the fake Date: `vi.setSystemTime` stands for a page too busy to run its timers,
        // and a faked `performance.now` would not see that time pass.
        nowMonotonicMs: () => {
            const nowMs = Date.now();
            afterOwnClockReads.shift()?.();
            return nowMs;
        },
        newEdgeOrderStreamId: crypto.randomUUID.bind(crypto),
        wsInbox: {
            subscribe: (subscriber) => {
                wsSubscribers.set(subscriber.id, subscriber);
                return () => wsSubscribers.delete(subscriber.id);
            },
            attach: () => {},
            detach: () => {},
            isAttached: () => true
        },
        recoveryOwners: new BrowserChannelRecoveryOwners(),
        topicSubscriptions: new BrowserTopicSubscriptions({
            http: {
                subscribeGroupTopic: () => Promise.reject(new Error('No channel in this fixture subscribes.')),
                unsubscribeGroupTopic: () => Promise.reject(new Error('No channel in this fixture subscribes.'))
            },
            timers: createDefaultTimers(),
            newRequestId: () => crypto.randomUUID()
        }),
        connect: async () => {
            await heldConnects.shift();
            return context;
        },
        readMiddleware: () => context,
        requireMiddleware: () => context,
        requireSession: () => context.session,
        resolveDefaultRoom: () => defaultRoom.ref,
        resolveCurrentRoomRef: () => currentRoom.ref,
        toRoomId: (room) => typeof room === 'string' ? room : room?.groupId,
        resolveRoomRef: (room) => typeof room !== 'string' ? room : unresolvedRoomIds.has(room) ? undefined : { ...EDGE_ORDER_TEST_ROOM, groupId: room },
        resolveRoomSendFence: (_room, explicit) => ({ minSnapshotVersion: explicit, rosterVersion: undefined }),
        readMessageMaxPayloadBytes: () => input.maxPayloadBytes ?? 64 * 1024,
        readRoomSessions: () => [],
        readPublicationPermissions: () => undefined,
        readInboundDiagnostics: () => (event) => diagnostics.push(event)
    });
    controller.noneKeptLosses.attach(context);
    return {
        messages: controller.operations,
        sent,
        diagnostics,
        heldConnects,
        currentRoom,
        defaultRoom,
        unresolvedRoomIds,
        deliver: async (carrier, message) => {
            if (carrier === 'rtc') {
                await rtcCallbacks.get(message.payload.typeId)?.onMessage(
                    message,
                    toResourceEntry(message.payload.typeId, {})
                );
                return;
            }
            for (const subscriber of wsSubscribers.values()) {
                await subscriber.onMessage(message);
            }
        },
        acknowledge: (carrier, message) =>
            settlementEpoch.settlements[carrier]({
                kind: 'acknowledgement',
                msgId: message.id.msgId,
                carrier,
                atMs: Date.now(),
                mode: 'receiver',
                confirmedHopPeerIds: [RECIPIENT_PEER_ID],
                unconfirmedHopPeerIds: [],
                expectedRecipientPeerIds: [RECIPIENT_PEER_ID],
                confirmedRecipientPeerIds: [RECIPIENT_PEER_ID],
                unconfirmedRecipientPeerIds: [],
                refusedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: [],
                complete: true,
                traceId: message.id.traceId
            }),
        hearNoneKept: (report) => hearNoneKept?.(report),
        supersede: (carrier, message) =>
            settlementEpoch.settlements[carrier]({
                kind: 'superseded',
                msgId: message.id.msgId,
                carrier,
                atMs: Date.now(),
                replacementMsgId: crypto.randomUUID(),
                detail: 'A newer message replaced it.',
                traceId: message.id.traceId
            }),
        // As the session's cleanup does: the lifecycle detaches, then the transport shuts down and ends the clock.
        detach: () => {
            controller.subscriptions.dropHeldEdgeOrderMessages();
            void serverTime.close();
        },
        endClock: async () => await serverTime.close(),
        reconnect: () => {
            connect.clock = createDefaultBrowserServerClockFixture(readServerClockMs);
        },
        stepServerClock: (byMs) => {
            serverClock.offsetMs += byMs;
        },
        afterNextOwnClockRead: (run) => {
            afterOwnClockReads.push(run);
        }
    };
}

/** Lets what an already resolved promise unblocked run: the page's sends are a few awaits deep. */
export async function settleTurns(): Promise<void> {
    await vi.advanceTimersByTimeAsync(0);
}

/** What the page stated it did not hand over: gaps, dropped arrivals and held messages it gave up. */
export function readEdgeOrderDrops(page: EdgeOrderPage): ALInboundRuntimeDiagnosticsEvent[] {
    return page.diagnostics.filter((event) => event.kind.startsWith('edge-order-') && !(event.kind === 'edge-order-arrival' && event.outcome === 'held'));
}
