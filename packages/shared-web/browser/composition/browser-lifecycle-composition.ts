import type { BrowserPageLifecycleFlush } from '@shared-web/browser/al-runtime/browser-page-lifecycle-flush.ts';
import { listenForPageSuspension } from '@shared-web/browser/connection/server-clock/listen-for-page-suspension.ts';
import type { BrowserDirectorRelayRuntime } from '@shared-web/browser/director/browser-director-relay-runtime.ts';
import type { BrowserLocalMediaSourceRuntime } from '@shared-web/browser/media/browser-local-media-source-runtime.ts';
import type { BrowserRemoteMediaStreamRuntime } from '@shared-web/browser/media/browser-remote-media-stream-runtime.ts';
import type { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import type { BrowserRallarMessageSubscriptions } from '@shared-web/browser/messages/browser-rallar-message-subscriptions.ts';
import type { BrowserRallarMessagesController } from '@shared-web/browser/messages/browser-rallar-messages-controller.ts';
import type { BrowserTopicSubscriptions } from '@shared-web/browser/messages/topic-subscription/browser-topic-subscriptions.ts';
import type { BrowserRealtimeReceiveRuntime } from '@shared-web/browser/realtime/browser-realtime-receive-runtime.ts';
import type { EnteredRoomRecovery } from '@shared-web/browser/rooms/entry/entered-room-recovery.ts';
import type { BrowserRtcLifecycleRuntime } from '@shared-web/browser/rtc/browser-rtc-lifecycle-runtime.ts';
import type { RallarLifecycleCoordinator } from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import type { RallarStatePort } from '@shared-web/browser/state-cache/rallar-state-store.ts';
import type { RallarWsController } from '@shared-web/browser/websocket/browser-rallar-ws-controller.ts';
import type { BrowserWebSocketInbox } from '@shared-web/browser/websocket/browser-websocket-inbox.ts';

export interface RegisterBrowserStateLifecycleInput {
    readonly lifecycle: RallarLifecycleCoordinator;
    readonly directorRelays: Pick<BrowserDirectorRelayRuntime, 'stopAll'>;
    readonly stateStore: Pick<RallarStatePort, 'attachCache' | 'detachCache' | 'emit'>;
}

export interface RegisterBrowserTransportLifecycleInput {
    readonly lifecycle: RallarLifecycleCoordinator;
    readonly messageSubscriptions: BrowserRallarMessageSubscriptions;
    readonly wsInbox: BrowserWebSocketInbox;
    readonly topicSubscriptions: BrowserTopicSubscriptions;
    readonly wsController: RallarWsController;
    readonly realtimeReceive: BrowserRealtimeReceiveRuntime;
    readonly rtcLifecycle: BrowserRtcLifecycleRuntime;
}

export interface RegisterBrowserDeliveryLifecycleInput {
    readonly lifecycle: RallarLifecycleCoordinator;
    readonly deliveries: Pick<BrowserRallarDeliveryRegistry, 'releaseAll'>;
    readonly resumedSends: Pick<BrowserRallarMessagesController, 'watchResumedSends'>;
}

export interface RegisterBrowserRoomsLifecycleInput {
    readonly lifecycle: RallarLifecycleCoordinator;
    readonly page: BrowserPageLifecycleFlush.Page;
    readonly enteredRoomRecovery: Pick<EnteredRoomRecovery, 'onConnectionEnd' | 'leaveEveryRoom'>;
}

export interface RegisterBrowserMediaLifecycleInput {
    readonly lifecycle: RallarLifecycleCoordinator;
    readonly localMediaSources: BrowserLocalMediaSourceRuntime;
    readonly remoteMediaStreams: BrowserRemoteMediaStreamRuntime;
}

/**
 * A page whose server clock ran out in an outage keeps its rooms (D1177), so the relays it runs in them go on over its
 * next connection. Every other end leaves the rooms and stops them.
 */
export function registerBrowserStateLifecycle(input: RegisterBrowserStateLifecycleInput): void {
    input.lifecycle.register({
        id: 'director-relays',
        order: 10,
        disconnected: (end) => {
            if (end.kind !== 'server-clock-ended') {
                input.directorRelays.stopAll();
            }
        },
        disconnectRequested: () => input.directorRelays.stopAll()
    });
    input.lifecycle.register({
        id: 'state-cache',
        order: 20,
        attach: () => input.stateStore.attachCache(),
        connected: () => input.stateStore.emit(),
        detach: () => input.stateStore.detachCache(),
        disconnected: () => input.stateStore.emit()
    });
}

export function registerBrowserTransportLifecycle(
    input: RegisterBrowserTransportLifecycleInput
): void {
    input.lifecycle.register({
        id: 'rtc-message-inbox',
        order: 30,
        attach: (context) => input.messageSubscriptions.attachRtc(context),
        detach: (context) => input.messageSubscriptions.detachRtc(context)
    });
    input.lifecycle.register({
        id: 'edge-order-held-messages',
        order: 35,
        detach: () => input.messageSubscriptions.dropHeldEdgeOrderMessages()
    });
    input.lifecycle.register({
        id: 'ws-inbox',
        order: 40,
        attach: (context) => input.wsInbox.attach(context),
        detach: (context) => input.wsInbox.detach(context)
    });
    input.lifecycle.register(input.topicSubscriptions);
    input.lifecycle.register({
        id: 'ws-status',
        order: 50,
        attach: (context) => input.wsController.attach(context),
        connected: () => input.wsController.connected(),
        detach: (context) => input.wsController.detach(context),
        disconnected: (end) => input.wsController.disconnected(end)
    });
    input.lifecycle.register({
        id: 'realtime-peer-lifecycle',
        order: 60,
        attach: (context) => input.realtimeReceive.attachPeerLifecycle(context),
        detach: (context) => input.realtimeReceive.detachPeerLifecycle(context)
    });
    input.lifecycle.register({
        id: 'rtc-status',
        order: 70,
        attach: (context) => input.rtcLifecycle.attach(context),
        connected: () => input.rtcLifecycle.connected(),
        detach: (context) => input.rtcLifecycle.detach(context),
        disconnected: () => input.rtcLifecycle.disconnected()
    });
    input.lifecycle.register({
        id: 'realtime-lanes',
        order: 80,
        attach: () => input.realtimeReceive.attachLaneCallbacks(),
        detach: (context) => input.realtimeReceive.detachLaneCallbacks(context)
    });
}

/**
 * A connect another page of the session replaced can no longer hear how its open sends end, so each handle ends
 * `unobservable` at once, before `rallar.ws.onLifecycle` delivers `disconnected`. A disconnect and a lost server clock
 * leave the handles as they are. Each connect watches the RTC sends with a WS fallback a reload resumed (P4), once its
 * page owns the session's durable work.
 */
export function registerBrowserDeliveryLifecycle(input: RegisterBrowserDeliveryLifecycleInput): void {
    input.lifecycle.register({
        id: 'replaced-connection-deliveries',
        order: 45,
        disconnected: (end) => {
            if (end.kind === 'connection-replaced') {
                input.deliveries.releaseAll();
            }
        }
    });
    input.lifecycle.register({
        id: 'resumed-fallback-sends',
        order: 46,
        attach: (context) => input.resumedSends.watchResumedSends(context)
    });
}

/** The page's own events are heard for as long as the page lives: it can hide while it has no connection. */
export function registerBrowserRoomsLifecycle(input: RegisterBrowserRoomsLifecycleInput): void {
    input.lifecycle.register({
        id: 'entered-room-recovery',
        order: 55,
        disconnected: (end) => input.enteredRoomRecovery.onConnectionEnd(end),
        disconnectRequested: () => input.enteredRoomRecovery.leaveEveryRoom()
    });
    listenForPageSuspension(input.page, () => input.enteredRoomRecovery.leaveEveryRoom(), {});
}

export function registerBrowserMediaLifecycle(
    input: RegisterBrowserMediaLifecycleInput
): void {
    input.lifecycle.register({
        id: 'media',
        order: 90,
        attach: () => input.remoteMediaStreams.attach(),
        detach: (context) => {
            input.remoteMediaStreams.stopForDisconnect(context);
            input.localMediaSources.stopForDisconnect();
        }
    });
}
