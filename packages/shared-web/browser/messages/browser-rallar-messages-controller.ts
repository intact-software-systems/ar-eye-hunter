import type { RallarCrdtMessageTransport } from '@shared-web/browser/crdt/browser-crdt-transport.ts';
import { createRallarCrdtMessageTransport } from '@shared-web/browser/crdt/create-rallar-crdt-message-transport.ts';
import { BrowserMessageInputValidator } from '@shared-web/browser/messages/browser-message-input-validator.ts';
import { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import { BrowserRallarMessageSubscriptions } from '@shared-web/browser/messages/browser-rallar-message-subscriptions.ts';
import { BrowserTypedMessageChannels } from '@shared-web/browser/messages/browser-typed-message-channels.ts';
import { EDGE_ORDER_RECEIVER_DEFAULT_LIMITS } from '@shared-web/browser/messages/edge-order/edge-order-receiver-limits.ts';
import {
    EDGE_ORDER_MAX_SEND_STREAMS,
    EdgeOrderSendStreams
} from '@shared-web/browser/messages/edge-order/edge-order-send-streams.ts';
import { EDGE_ORDER_ACKNOWLEDGED_SETTLE_MS } from '@shared-web/browser/messages/edge-order/edge-order-sender.ts';
import { EDGE_ORDER_DEFAULT_STREAM_WAITS } from '@shared-web/browser/messages/edge-order/edge-order-stream-waits.ts';
import { BrowserNoneKeptLosses } from '@shared-web/browser/messages/none-kept/browser-none-kept-losses.ts';
import type {
    RallarMessageListener,
    RallarRoomMessageChannelDefinition,
    RallarRtcSendInput,
    RallarTypedMessageChannel,
    RallarTypedMessageChannelDefinition,
    RallarWsSendInput
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import type { RallarMessageSelectorInput } from '@shared-web/browser/messages/rallar-message-selectors.ts';
import { BrowserMessageReplyInbox } from '@shared-web/browser/messages/reply/browser-message-reply-inbox.ts';
import type { BrowserChannelRecoveryOwners } from '@shared-web/browser/messages/tab-inbound/browser-channel-recovery-owners.ts';
import { type BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import type { RallarMessageReplySender } from '@shared-web/browser/messages/to-rallar-message.ts';
import type { BrowserTopicSubscriptions } from '@shared-web/browser/messages/topic-subscription/browser-topic-subscriptions.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import type { RoomSendFence } from '@shared-web/browser/rooms/room-state-store.ts';
import type { BrowserWebSocketInbox } from '@shared-web/browser/websocket/browser-websocket-inbox.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { readBrowserServerExpiryEpochMs } from '../connection/server-clock/browser-server-clock-session.ts';
import type { BrowserRallarDeliveryRegistry } from './browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from './browser-rallar-message-dispatch.ts';
import type { BrowserSessionDeliveries } from './browser-session-deliveries.ts';
import type { BrowserPublicationStages } from './publication/browser-publication-stages.ts';

export namespace BrowserRallarMessagesController {
    export interface Input {
        readonly creation: BrowserRallarMessageSender.Creation;
        readonly deliveries: BrowserRallarDeliveryRegistry;
        readonly sessionDeliveries: BrowserSessionDeliveries;
        readonly publicationStages: BrowserPublicationStages;
        /** The page's timers: edge order releases what it holds by them. */
        readonly timers: Pick<Timers, 'schedule'>;
        /** The page's own monotonic clock: edge order measures a listener's run time by it. */
        readonly nowMonotonicMs: () => number;
        /** Mints an edge-ordered send stream's id in memory; never derived from the session. */
        readonly newEdgeOrderStreamId: () => string;
        readonly wsInbox: BrowserWebSocketInbox;
        /** Where `channel(...)` registers a definition's recovery owner, for the resync recovery to find. */
        readonly recoveryOwners: BrowserChannelRecoveryOwners;
        /** The tab's record of what it handed its app, kept across connects. */
        readonly handOvers: BrowserMessageHandOvers;
        /** Where each connect's inbound runtimes tell the ranges of a conversation they skip. */
        readonly orderingTrackBreaks: SynchronousNotifications<ALInboundOrderingSkip>;
        /** Where a granted room channel's `subscribe` holds the session's election to receive its topic. */
        readonly topicSubscriptions: BrowserTopicSubscriptions;
        connect(capture?: Pick<RallarOperationOptions, 'rtcCaptureMode' | 'rtcCaptureContext'>): Promise<ApiMiddleware>;
        readMiddleware(): ApiMiddleware | undefined;
        requireMiddleware(): ApiMiddleware;
        requireSession(): AuthSession;
        resolveDefaultRoom(): string | GroupRef | undefined;
        resolveCurrentRoomRef(): GroupRef | undefined;
        toRoomId(room: string | GroupRef | undefined): string | undefined;
        resolveRoomRef(room: string | GroupRef | undefined): GroupRef | undefined;
        resolveRoomSendFence(room: string | GroupRef | undefined, explicitMinSnapshotVersion?: number): RoomSendFence;
        readMessageMaxPayloadBytes(): number;
        readPublicationPermissions: BrowserRallarMessageDispatch.Input['readPublicationPermissions'];
        readRoomSessions: BrowserRallarMessageDispatch.Input['readRoomSessions'];
        /** The session's port, read when a reply is dropped. */
        readInboundDiagnostics(): ALInboundRuntimeDiagnosticsSink;
    }
}

export class BrowserRallarMessagesController {
    private readonly dispatch: BrowserRallarMessageDispatch;
    private readonly sender: BrowserRallarMessageSender;
    public readonly subscriptions: BrowserRallarMessageSubscriptions;
    public readonly operations: RallarMessagesOperations;
    /** Each connect is attached to it, so channels declared before one hear of their lost receivers. */
    public readonly noneKeptLosses: BrowserNoneKeptLosses;
    public readonly crdtTransport: RallarCrdtMessageTransport;

    public constructor(input: BrowserRallarMessagesController.Input) {
        const inputValidator = new BrowserMessageInputValidator({
            readMaxPayloadBytes: input.readMessageMaxPayloadBytes
        });
        const edgeOrderStreams = new EdgeOrderSendStreams({
            newStreamId: input.newEdgeOrderStreamId,
            maxStreams: EDGE_ORDER_MAX_SEND_STREAMS,
            acknowledgedSettleMs: EDGE_ORDER_ACKNOWLEDGED_SETTLE_MS
        });
        this.dispatch = new BrowserRallarMessageDispatch({
            deliveries: input.deliveries,
            sessionDeliveries: input.sessionDeliveries,
            publicationStages: input.publicationStages,
            readPublicationPermissions: input.readPublicationPermissions,
            readRoomSessions: input.readRoomSessions
        });
        const sender = createMessageSender(input, { dispatch: this.dispatch, inputValidator, edgeOrderStreams });
        this.sender = sender;
        const sendReply: RallarMessageReplySender = async (request, payload, options) =>
            await sender.sendReply(request, payload, options);
        this.subscriptions = new BrowserRallarMessageSubscriptions({
            wsInbox: input.wsInbox,
            handOvers: input.handOvers,
            sendReply,
            readMiddleware: input.readMiddleware,
            readInboundDiagnostics: input.readInboundDiagnostics,
            edgeOrderLimits: EDGE_ORDER_RECEIVER_DEFAULT_LIMITS,
            edgeOrderDefaultWaits: EDGE_ORDER_DEFAULT_STREAM_WAITS,
            timers: input.timers,
            nowMonotonicMs: input.nowMonotonicMs
        });
        new BrowserMessageReplyInbox({
            wsInbox: input.wsInbox,
            deliveries: input.deliveries,
            sendReply,
            readInboundDiagnostics: input.readInboundDiagnostics
        }).start();

        this.noneKeptLosses = new BrowserNoneKeptLosses({ readMiddleware: input.readMiddleware });
        this.operations = this.createOperations(inputValidator, input, {
            readUsage: () => {
                const context = input.requireMiddleware();
                const serverNowMs = readBrowserServerExpiryEpochMs(context.serverTime);
                edgeOrderStreams.closeEndedSends(serverNowMs);
                return {
                    ...context.middleware.volatileBudget.readReport(serverNowMs),
                    ...input.deliveries.getReplyCounts(),
                    publication: input.publicationStages.readReport(context),
                    ordering: context.middleware.orderingCounters.readReport(),
                    congestionEpisodes: context.middleware.congestionEpisodes.readReport(),
                    edgeOrder: { ...this.subscriptions.getEdgeOrderUsage(), ...edgeOrderStreams.getUsage() },
                    orderedTrackRate: context.middleware.orderedTrackRate.limits
                };
            },
            readLinkEstimateDiagnostics: () => input.requireMiddleware().middleware.linkEstimates.readReport()
        });
        this.crdtTransport = createRallarCrdtMessageTransport(this.operations);
    }

    /**
     * Watches the RTC sends with a WS fallback that a reload resumed (P4), once this page owns the session's durable
     * work in `context`'s connect.
     */
    watchResumedSends(context: ApiMiddleware): void {
        void this.dispatch.watchResumedLegs(context);
    }

    private createOperations(
        inputValidator: BrowserMessageInputValidator,
        channelOwners: Pick<
            BrowserRallarMessagesController.Input,
            'recoveryOwners' | 'topicSubscriptions' | 'orderingTrackBreaks'
        >,
        sessionReads: Pick<RallarMessagesOperations, 'readUsage' | 'readLinkEstimateDiagnostics'>
    ): RallarMessagesOperations {
        const rtc: RallarMessagesOperations['rtc'] = {
            send: async <T>(sendInput: RallarRtcSendInput<T>) => await this.sender.sendRtc(sendInput, undefined),
            onMessage: <T>(
                selector: RallarMessageSelectorInput,
                listener: RallarMessageListener<T>
            ) => this.subscriptions.subscribe('rtc', selector, listener)
        };
        const ws: RallarMessagesOperations['ws'] = {
            send: async <T>(sendInput: RallarWsSendInput<T>) => await this.sender.sendWs(sendInput, undefined),
            onMessage: <T>(
                selector: RallarMessageSelectorInput,
                listener: RallarMessageListener<T>
            ) => this.subscriptions.subscribe('ws', selector, listener)
        };
        const channels = new BrowserTypedMessageChannels({
            inputValidator,
            sender: this.sender,
            rtc,
            ws,
            recoveryOwners: channelOwners.recoveryOwners,
            topicSubscriptions: channelOwners.topicSubscriptions,
            edgeOrder: this.subscriptions,
            noneKeptLosses: this.noneKeptLosses
        });
        return {
            rtc,
            ws,
            channel: <T>(
                definition: RallarTypedMessageChannelDefinition
            ): RallarTypedMessageChannel<T> => channels.channel<T>(definition),
            room: <T>(
                definition: RallarRoomMessageChannelDefinition
            ): RallarTypedMessageChannel<T> => channels.room<T>(definition),
            onOrderingTrackBreak: (listener) => {
                const subscription = channelOwners.orderingTrackBreaks.subscribe(listener);
                return () => subscription.unsubscribe();
            },
            ...sessionReads
        };
    }
}

/** What the controller builds once and shares with its sender. */
interface MessageSenderParts {
    readonly dispatch: BrowserRallarMessageDispatch;
    readonly inputValidator: BrowserMessageInputValidator;
    readonly edgeOrderStreams: EdgeOrderSendStreams;
}

function createMessageSender(
    input: BrowserRallarMessagesController.Input,
    parts: MessageSenderParts
): BrowserRallarMessageSender {
    return new BrowserRallarMessageSender({
        creation: input.creation,
        deliveries: input.deliveries,
        dispatch: parts.dispatch,
        sessionDeliveries: input.sessionDeliveries,
        inputValidator: parts.inputValidator,
        edgeOrderStreams: parts.edgeOrderStreams,
        connect: input.connect,
        requireSession: input.requireSession,
        resolveDefaultRoom: input.resolveDefaultRoom,
        resolveCurrentRoomRef: input.resolveCurrentRoomRef,
        toRoomId: input.toRoomId,
        resolveRoomRef: input.resolveRoomRef,
        resolveRoomSendFence: input.resolveRoomSendFence
    });
}
