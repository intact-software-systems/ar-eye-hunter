import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    decodePersistedALMessageRow,
    type ALMessageRejection
} from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AppTopics, EnqueuedType } from '@shared/api/api-config.ts';
import { isStateSnapshotTopic } from '@shared/api/state-snapshot-page.ts';
import { hasServerPushedViewTopic } from '@shared/api/views/view-invalidation.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultBackgroundTimers, type Timers } from '@shared/resilience/timers.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import type { WsQueueBoxServerClusterPublication } from '@shared/services/ws-queue-box-server/ws-queue-box-server-cluster-publication.ts';
import type { WsServerTargetResolver } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { WsQueueBoxServerTargetResolution } from '@shared/services/ws-queue-box-server/ws-queue-box-server-target-resolution.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { writeViewResync } from '../websocket/write-view-resync.ts';

import { toAppInboxEntryCompletionAwaitability } from '../app-inbox/app-inbox-command-identity.ts';
import { isAppInboxRetryableConflict } from '../app-inbox/app-inbox-error-classification.ts';
import { AppInboxDequeuePassTiming } from '../app-inbox/handler/app-inbox-dequeue-pass-timing.ts';
import { validateRtcSignalingMessage } from '../communication/decode-rtc-signaling-route.ts';
import { isInstanceLocalRtcSignal } from '../communication/is-instance-local-rtc-signal.ts';
import { nowMs } from '../observability/timing.ts';
import { installAppInboxCompletionNoticeSubscriber } from '../queue-pubsub/app-inbox-completion-notice.ts';
import { installLiveWsNoticeSubscriber, sendReceivedLiveWsNotice } from '../queue-pubsub/live-ws-notice-subscriber.ts';
import {
    createQueueBoxPubSubOutboxPublisher,
    installQueueBoxPubSubBridge,
    type QueueBoxPubSubOutboxPublisher
} from '../queue-pubsub/queue-box-pub-sub-bridge.ts';
import { RoomSendReceivers } from '../queue-pubsub/room-send-receivers.ts';
import { createWsServerTargetResolver } from '../websocket/targets/create-ws-server-target-resolver.ts';
import { initialiseRallarServerCacheRepositories } from './cache-repositories.ts';
import type {
    CreateRallarMiddlewareOptions,
    RallarMiddlewareDequeuePassTimingOptions,
    RallarMiddlewareInfrastructure
} from './rallar-middleware-construction.ts';

interface InstallMiddlewareLiveWsNoticeSubscriberInput {
    readonly options: CreateRallarMiddlewareOptions;
    readonly webSocketServer: JsonWebSocketServer;
    readonly targetResolver: WsServerTargetResolver;
    readonly wsQBoxServerService: RallarMiddlewareInfrastructure['wsQBoxServerService'];
}

/**
 * The queues an AppInbox-pipeline writer fills: its command rows, the outbox rows its commit writes, and
 * the WS outbox rows its state sync writes. AL work rows are written only by their own runtime.
 */
const APP_INBOX_PIPELINE_TYPES: ReadonlySet<string> = new Set([
    EnqueuedType.APP_INBOX,
    EnqueuedType.APP_OUTBOX,
    EnqueuedType.WS_OUTBOX
]);

/** A pub/sub requeue puts a failed remote send's WS outbox row back. */
const PUB_SUB_REQUEUE_TYPES: ReadonlySet<string> = new Set([EnqueuedType.WS_OUTBOX]);

interface CreateMiddlewareWsQueueBoxServerInput {
    readonly options: CreateRallarMiddlewareOptions;
    readonly queueEngine: InboxOutboxEngine;
    readonly webSocketServer: JsonWebSocketServer;
    readonly targetResolver: WsServerTargetResolver;
    readonly clusterPublisher: WsQueueBoxServerClusterPublication.Publisher | undefined;
}

/** The pub/sub bridge this instance joins: the options it was given, and the publisher built from them. */
interface MiddlewareQueuePubSub {
    readonly bridgeOptions: NonNullable<CreateRallarMiddlewareOptions['queuePubSubBridge']>;
    readonly publisher: QueueBoxPubSubOutboxPublisher;
}

interface InstallMiddlewareQueuePubSubBridgeInput {
    readonly options: CreateRallarMiddlewareOptions;
    readonly queueEngine: InboxOutboxEngine;
    /** Absent on a single instance: no bridge is joined. */
    readonly queuePubSub: MiddlewareQueuePubSub | undefined;
    readonly wsQBoxServerService: RallarMiddlewareInfrastructure['wsQBoxServerService'];
}

export function createRallarMiddlewareInfrastructure(
    options: CreateRallarMiddlewareOptions,
    queueEngine: InboxOutboxEngine
): RallarMiddlewareInfrastructure {
    initialiseRallarServerCacheRepositories();
    const webSocketServer = options.webSocketServer ?? new JsonWebSocketServer();
    const targetResolver = options.targetResolver ??
        createWsServerTargetResolver(webSocketServer, {
            findGroupSnapshotByRef: options.findGroupSnapshotByRef,
            findClientSnapshotByRef: options.findClientSnapshotByRef,
            now: options.now,
            grantedTopics: options.grantedTopics
        });
    const queuePubSub = createMiddlewareQueuePubSub(options, webSocketServer);
    const wsQBoxServerService = createMiddlewareWsQueueBoxServer({
        options,
        queueEngine,
        webSocketServer,
        targetResolver,
        clusterPublisher: queuePubSub?.publisher.publish
    });
    const queuePubSubBridgeReadiness = installMiddlewareQueuePubSubBridge({
        options,
        queueEngine,
        queuePubSub,
        wsQBoxServerService
    });
    const liveWsNoticeSubscriberReadiness = Promise.all([
        installMiddlewareLiveWsNoticeSubscriber({
            options,
            webSocketServer,
            targetResolver,
            wsQBoxServerService
        }),
        installMiddlewareAppInboxCompletionNoticeSubscriber(options)
    ]).then(() => undefined);

    return {
        wsQBoxServerService,
        inboxQueueReader: createMiddlewareInboxQueueReader(options, queueEngine),
        outboxQueueReader: createMiddlewareOutboxQueueReader(options),
        appInboxResilience: options.resilience.appInbox ?? options.resilience.inbox,
        appOutboxResilience: options.resilience.appOutbox,
        queuePubSubBridgeReadiness,
        liveWsNoticeSubscriberReadiness,
        stopReceivingClusterNotices: () => queuePubSub?.publisher.stopReceiving(),
        wakeQueueEngine: () => queueEngine.wakeAfterExternalWrite(APP_INBOX_PIPELINE_TYPES)
    };
}

/** The pub/sub bridge's publishing end, built before the WS service that publishes through it. */
function createMiddlewareQueuePubSub(
    options: CreateRallarMiddlewareOptions,
    webSocketServer: JsonWebSocketServer
): MiddlewareQueuePubSub | undefined {
    const bridgeOptions = options.queuePubSubBridge;
    if (bridgeOptions === undefined) {
        return undefined;
    }
    const timers = bridgeOptions.timers ?? createDefaultBackgroundTimers();
    const publisher = createQueueBoxPubSubOutboxPublisher({
        bridge: bridgeOptions.bridge,
        channel: bridgeOptions.channel,
        publisherId: bridgeOptions.publisherId,
        timing: bridgeOptions.timing,
        timers,
        receiptObserver: options.wsReceiptObserver,
        capturedRecipientEligibilityFilters: options.capturedRecipientEligibilityFilters,
        roomSendReceivers: createMiddlewareRoomSendReceivers(options, webSocketServer, timers)
    });
    return { bridgeOptions, publisher };
}

/** Absent when the composition brings its own target resolver, which owns where its receivers come from. */
function createMiddlewareRoomSendReceivers(
    options: CreateRallarMiddlewareOptions,
    socket: JsonWebSocketServer,
    timers: Timers
): RoomSendReceivers | undefined {
    const { targetResolver, findGroupSnapshotByRef, readCurrentGroupSnapshot, now, grantedTopics } = options;
    if (
        targetResolver !== undefined || findGroupSnapshotByRef === undefined || readCurrentGroupSnapshot === undefined
    ) {
        return undefined;
    }
    return new RoomSendReceivers({
        socket,
        timers,
        findRoomList: findGroupSnapshotByRef,
        readCurrentRoom: readCurrentGroupSnapshot,
        resolveReceivers: (message, room) =>
            new WsQueueBoxServerTargetResolution({
                socket,
                targetResolver: createWsServerTargetResolver(socket, {
                    findGroupSnapshotByRef: () => room,
                    findClientSnapshotByRef: undefined,
                    now,
                    grantedTopics
                })
            }).resolveOutboundRecipients(message).map((recipient) => recipient.peerId)
    });
}

function installMiddlewareQueuePubSubBridge(input: InstallMiddlewareQueuePubSubBridgeInput): Promise<void> {
    const { options, queueEngine, queuePubSub, wsQBoxServerService } = input;
    if (queuePubSub === undefined) {
        return Promise.resolve();
    }
    const { bridgeOptions, publisher } = queuePubSub;
    return installQueueBoxPubSubBridge({
        publisher,
        wsQBoxServerService,
        clock: bridgeOptions.clock,
        retryPolicy: bridgeOptions.retryPolicy,
        jitterUnit: bridgeOptions.jitterUnit,
        onValidatedOutboxKeyReceived: (entry) => {
            bridgeOptions.onValidatedOutboxKeyReceived?.(entry);
            if (entry.key.topicId === AppTopics.viewInvalidated) {
                wsQBoxServerService.sessionViewObservers.acceptCommitted(decodePersistedALMessageRow(entry));
            }
        },
        onSubscribed: () =>
            writeViewResync(wsQBoxServerService, {
                messageId: crypto.randomUUID(),
                createdAtEpochMs: (options.now ?? Date.now)()
            }),
        wakeQueueEngine: () => queueEngine.wakeAfterExternalWrite(PUB_SUB_REQUEUE_TYPES)
    });
}

function installMiddlewareAppInboxCompletionNoticeSubscriber(options: CreateRallarMiddlewareOptions): Promise<void> {
    const notifications = options.appInboxDequeueOptions.completionNotifications;
    if (options.appInboxCompletionNotices === undefined || notifications === undefined) {
        return Promise.resolve();
    }
    return installAppInboxCompletionNoticeSubscriber({ ...options.appInboxCompletionNotices, notifications });
}

/** The engine joins each row the reader's flight takes on stop, and each settlement wakes it to top the flight up. */
function createMiddlewareInboxQueueReader(
    options: CreateRallarMiddlewareOptions,
    queueEngine: InboxOutboxEngine
): InboxQueueReader {
    const inboxQueueReader = new InboxQueueReader(
        options.inbox,
        {
            ...options.appInboxDequeueOptions,
            isRetryableConflict: isAppInboxRetryableConflict,
            toCompletionAwaitability: toAppInboxEntryCompletionAwaitability,
            flightEntryListener: (settlement) =>
                queueEngine.retainSettlingWork(InboxQueueReader.INBOX_ENQUEUE_TYPE, settlement)
        }
    );
    installDequeuePassTiming(inboxQueueReader, InboxQueueReader.INBOX_ENQUEUE_TYPE, options.appInboxDequeuePassTiming);
    return inboxQueueReader;
}

function createMiddlewareOutboxQueueReader(options: CreateRallarMiddlewareOptions): OutboxQueueReader {
    const outboxQueueReader = new OutboxQueueReader(options.outbox ?? options.inbox);
    installDequeuePassTiming(
        outboxQueueReader,
        OutboxQueueReader.OUTBOX_ENQUEUE_TYPE,
        options.appInboxDequeuePassTiming
    );
    return outboxQueueReader;
}

/** Each reader observes its own passes, so each gets its own timing with the server's one sink. */
function installDequeuePassTiming(
    reader: Pick<InboxQueueReader, 'onDequeuePassDo'>,
    queueType: string,
    timing: RallarMiddlewareDequeuePassTimingOptions | undefined
): void {
    if (timing === undefined) {
        return;
    }
    reader.onDequeuePassDo(
        new AppInboxDequeuePassTiming({ database: timing.database, nowMs }, {
            serviceId: timing.serviceId,
            queueType,
            sink: timing.sink
        })
    );
}

function createMiddlewareWsQueueBoxServer(
    { options, queueEngine, webSocketServer, targetResolver, clusterPublisher }: CreateMiddlewareWsQueueBoxServerInput
): RallarMiddlewareInfrastructure['wsQBoxServerService'] {
    return createDefaultWsQueueBoxServerService({
        queueEngine,
        outbox: options.outbox ?? options.inbox,
        socket: webSocketServer,
        name: options.wsRuntimeName ?? 'default-qbox-server',
        targetResolver,
        readProducerProvenance: options.readWsOutboxProducerProvenance,
        capturedRecipientEligibilityFilters: options.capturedRecipientEligibilityFilters,
        readAuthenticatedConnectionScope: options.readAuthenticatedConnectionScope,
        inboundStores: options.inboundStores,
        inboundVolatileStores: options.inboundVolatileStores,
        keepsVolatileMessageInMemory: options.keepsVolatileMessageInMemory,
        clusterPublisher,
        outboundStores: options.outboundStores,
        receiptRecordStores: options.receiptRecordStores,
        dequeueResilience: options.resilience.outbox,
        deliveryDiagnostics: options.wsDeliveryDiagnostics,
        outboundDiagnostics: options.wsOutboundDiagnostics,
        outboundSettlements: options.wsOutboundSettlements,
        inboundDiagnostics: options.wsInboundDiagnostics,
        receiptObserver: options.wsReceiptObserver,
        receiptLosses: options.wsReceiptLosses,
        capacityCounts: options.wsCapacityCounts,
        isExemptSignal: isInstanceLocalRtcSignal,
        parkLosses: options.wsParkLosses,
        dequeueTiming: options.wsDequeueTiming,
        authorizeInboundMessage: authorizeMiddlewareALIngress,
        forwardsRoomScopedMessages: false
    });
}

function installMiddlewareLiveWsNoticeSubscriber(
    input: InstallMiddlewareLiveWsNoticeSubscriberInput
): Promise<void> {
    const { options, webSocketServer, targetResolver, wsQBoxServerService } = input;
    if (!options.liveWsNoticeSubscriber) {
        return Promise.resolve();
    }
    const targetResolution = new WsQueueBoxServerTargetResolution({ socket: webSocketServer, targetResolver });
    return installLiveWsNoticeSubscriber({
        ...options.liveWsNoticeSubscriber,
        onSubscribed: () =>
            writeViewResync(wsQBoxServerService, {
                messageId: crypto.randomUUID(),
                createdAtEpochMs: (options.now ?? Date.now)()
            }),
        inboundStores: options.inboundStores ? [options.inboundStores.admissionStore] : [],
        resolveBroadRecipientSessionIds: (message) =>
            targetResolution.resolveOutboundRecipients(message).map((recipient) => recipient.connectionId),
        sendToTargetsWithResult: (delivery) => sendReceivedLiveWsNotice(wsQBoxServerService, delivery)
    });
}

function authorizeMiddlewareALIngress(message: ALMessage): Either<ALMessageRejection, ALMessage> {
    if (hasServerPushedViewTopic(message)) {
        return Either.ofLeft({ code: 'unauthorized', message: 'Account view notices are server publications only' });
    }
    if (
        isStateSnapshotTopic(message.route.topicId) || isStateSnapshotTopic(message.payload.typeId) ||
        message.route.topicId === AppTopics.clientStateEvent || message.payload.typeId === AppTopics.clientStateEvent ||
        message.route.topicId === AppTopics.groupStateEvent || message.payload.typeId === AppTopics.groupStateEvent ||
        isStateSnapshotPageResource(message.payload.resource)
    ) {
        return Either.ofLeft({ code: 'unsupported', message: 'State sync uses its own admission owner' });
    }
    const routeIsSignaling = message.route.topicId === AppTopics.rtcSignaling;
    const payloadIsSignaling = message.payload.typeId === AppTopics.rtcSignaling;
    if (routeIsSignaling || payloadIsSignaling) {
        if (!routeIsSignaling || !payloadIsSignaling) {
            return Either.ofLeft({ code: 'malformed', message: 'RTC signaling topic and payload type must agree' });
        }
        return validateRtcSignalingMessage(message);
    }
    return Either.ofRight(message);
}

function isStateSnapshotPageResource(resource: string): boolean {
    try {
        return isStateSnapshotPageValue(JSON.parse(resource));
    }
    catch {
        return false;
    }
}

function isStateSnapshotPageValue(value: unknown): value is Readonly<{ kind: 'state-snapshot-page'; }> {
    return typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'state-snapshot-page';
}
