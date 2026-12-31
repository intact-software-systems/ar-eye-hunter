import {
    toBrowserRtcCaptureIntent,
    type BrowserRtcCaptureIntent
} from '@shared-web/browser/connection/browser-rtc-capture-intent.ts';
import type {
    BrowserMessageInputValidator,
    ResolvedWsMessageInput
} from '@shared-web/browser/messages/browser-message-input-validator.ts';
import {
    endEdgeOrderSendOnFailure,
    type EdgeOrderOpenSend,
    type EdgeOrderSendStreams
} from '@shared-web/browser/messages/edge-order/edge-order-send-streams.ts';
import { toEdgeOrderWireJson } from '@shared-web/browser/messages/edge-order/edge-order-wire-payload.ts';
import { toEdgeOrderChannelSend } from '@shared-web/browser/messages/edge-order/to-edge-order-channel-send.ts';
import { validateEdgeOrderPeer } from '@shared-web/browser/messages/edge-order/validate-edge-order-send.ts';
import type {
    RallarMessageHandle,
    RallarMessagePayload,
    RallarMessageReplyOptions,
    RallarMessageSendBase,
    RallarRtcSendInput,
    RallarTypedMessageSendStrategy,
    RallarWsSendInput
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import {
    isBrowserWsOnlySend,
    resolveBrowserChannelAccess,
    resolveBrowserStorageUnavailablePolicy,
    toBrowserMessageSendDefaults,
    toPrincipalTarget,
    toRoomFallbackMessage,
    type BrowserMessageSendDefaults,
    type BrowserTypedChannelPolicy
} from '@shared-web/browser/messages/to-browser-message-send-defaults.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import type { RoomSendFence } from '@shared-web/browser/rooms/room-state-store.ts';
import {
    newALRoute,
    toALGroupTargetKey,
    type ALActions,
    type ALBroadcastMessageBuilderOptions,
    type ALMessage,
    type newALBroadcastMessage,
    type newALMulticastMessage,
    type newALPrincipalBroadcastMessage,
    type newALUnicastMessage
} from '@shared/al-contracts/al-contract.ts';
import { toALReplyActions } from '@shared/al-contracts/reply/to-al-reply-actions.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { throwRallarValidation, type RallarValidationIssue } from '@shared/api/rallar-validation.ts';
import {
    readBrowserServerExpiryEpochMs,
    readBrowserServerMessageTimes,
    type BrowserServerMessageTimes
} from '../connection/server-clock/browser-server-clock-session.ts';

import type { BrowserRallarDeliveryRegistry } from './browser-rallar-delivery-registry.ts';
import type { BrowserRallarMessageDispatch } from './browser-rallar-message-dispatch.ts';
import type { BrowserSessionDeliveries } from './browser-session-deliveries.ts';
import {
    createBrowserUnicastMessage,
    validateBrowserPeerInput,
    validateBrowserPeerServer,
    validateRoomContext
} from './create-browser-unicast-message.ts';
import { toBrowserPublicationDelivery } from './publication/to-browser-publication-delivery.ts';
import { toBrowserPublicationRequest } from './publication/to-browser-publication-request.ts';
import { toBrowserReplySendInput } from './reply/to-browser-reply-send-input.ts';
import {
    validateBrowserRtcPeerSend,
    validateRtcSendNamesNoPeer,
    type BrowserRtcPeerSend
} from './send-validation/validate-browser-rtc-peer-send.ts';

/** The room an RTC send names and the room's reference, both read from the page once, at the call. */
interface RtcRoomAtCall {
    readonly room: string | GroupRef | undefined;
    readonly roomRef: GroupRef | undefined;
}

interface ResolvedRtcMessageTarget {
    readonly room: string | GroupRef | undefined;
    readonly roomId: string;
    readonly roomRef: GroupRef;
}

/** A send's first leg before its channel decides its access, what storage may refuse and, on a live channel, its publication. */
interface BrowserDeliveryStart
    extends
        Omit<
            BrowserRallarMessageDispatch.Delivery,
            'access' | 'onStorageUnavailable' | 'publication' | 'admittedCopy'
        > {
    readonly channel: BrowserTypedChannelPolicy | undefined;
    /**
     * Defined exactly for an edge-ordered channel's send that took its position at the call, whose stream reads the
     * send's end from its handle. A live channel's value takes its position when it leaves the stage instead.
     */
    readonly edgeOrderSend: EdgeOrderOpenSend | undefined;
}

interface CapturedMessagePayload {
    readonly serialized: string;
    readonly issues: readonly RallarValidationIssue[];
}

interface CreateWsMessageInput<T> {
    readonly times: BrowserServerMessageTimes;
    readonly resolved: ResolvedWsMessageInput<T>;
    readonly room: string | GroupRef | undefined;
    readonly payloadValidation: CapturedMessagePayload;
    readonly session: AuthSession;
    readonly channel: BrowserTypedChannelPolicy | undefined;
    readonly actions: ALActions | undefined;
}

interface ScopedSend<T> {
    readonly send: RallarWsSendInput<T>;
    readonly carrier: 'ws' | 'rtc';
    readonly channel: BrowserTypedChannelPolicy | undefined;
    readonly actions: ALActions | undefined;
}

/** What a send fixes at its call, before it awaits anything: its validated payload and its edge-order position. */
interface SendAtCall {
    readonly captured: CapturedMessagePayload;
    readonly edgeOrderSend: EdgeOrderOpenSend | undefined;
}

/**
 * A peer send under the fallback strategy as its call fixed it: the room each route would address, read from the page
 * there, and its payload and position.
 */
interface FallbackPeerCall<T> {
    readonly peer: BrowserRtcPeerSend<T>;
    readonly channel: BrowserTypedChannelPolicy | undefined;
    readonly rtcRoom: RtcRoomAtCall;
    readonly wsAudience: ResolvedWsAudience<T>;
    readonly atCall: SendAtCall;
}

/** A scoped send whose audience is resolved and whose options are validated: what is left is its connect and its message. */
interface ScopedMessageSend<T> {
    readonly scoped: ScopedSend<T>;
    readonly capture: BrowserRtcCaptureIntent;
    readonly room: string | GroupRef | undefined;
    readonly resolved: ResolvedWsMessageInput<T>;
}

/** A peer-addressed RTC send whose options are validated: what is left is its connect and its message. */
interface RtcPeerMessageSend<T> {
    readonly peer: BrowserRtcPeerSend<T>;
    readonly capture: BrowserRtcCaptureIntent;
    readonly resolved: ResolvedWsMessageInput<T>;
    readonly channel: BrowserTypedChannelPolicy | undefined;
}

interface ResolvedWsAudience<T> {
    readonly room: string | GroupRef | undefined;
    readonly resolved: ResolvedWsMessageInput<T>;
}

/** A room send whose target is resolved and whose options are validated: what is left is its connect and its message. */
interface RoomMessageSend<T> {
    readonly input: RallarRtcSendInput<T>;
    readonly capture: BrowserRtcCaptureIntent;
    readonly target: ResolvedRtcMessageTarget;
    readonly carrier: 'rtc' | 'ws';
    readonly canFallback: boolean;
    readonly channel: BrowserTypedChannelPolicy | undefined;
}

interface CreateRtcMessageInput<T> {
    readonly times: BrowserServerMessageTimes;
    readonly input: RallarRtcSendInput<T>;
    readonly payloadValidation: CapturedMessagePayload;
    readonly target: ResolvedRtcMessageTarget;
    readonly session: AuthSession;
    readonly channel: BrowserTypedChannelPolicy | undefined;
}

export namespace BrowserRallarMessageSender {
    /** Canonical AL constructors own message ID, clock, serialization and deadline policy. */
    export interface Creation {
        readonly createUnicast: typeof newALUnicastMessage;
        readonly createMulticast: typeof newALMulticastMessage;
        readonly createBroadcast: typeof newALBroadcastMessage;
        readonly createPrincipalBroadcast: typeof newALPrincipalBroadcastMessage;
        newResourceId(): string;
    }

    export interface TypedInput<T> extends RallarRtcSendInput<T>, RallarWsSendInput<T> {
        readonly strategy?: RallarTypedMessageSendStrategy;
    }

    export interface Input {
        readonly creation: Creation;
        readonly deliveries: BrowserRallarDeliveryRegistry;
        readonly dispatch: BrowserRallarMessageDispatch;
        readonly sessionDeliveries: BrowserSessionDeliveries;
        readonly inputValidator: BrowserMessageInputValidator;
        /** Where an edge-ordered channel's send takes its position, once only its connect can still refuse it. */
        readonly edgeOrderStreams: EdgeOrderSendStreams;
        connect(capture?: Pick<RallarOperationOptions, 'rtcCaptureMode' | 'rtcCaptureContext'>): Promise<ApiMiddleware>;
        requireSession(): AuthSession;
        resolveDefaultRoom(): string | GroupRef | undefined;
        resolveCurrentRoomRef(): GroupRef | undefined;
        toRoomId(room: string | GroupRef | undefined): string | undefined;
        resolveRoomRef(room: string | GroupRef | undefined): GroupRef | undefined;
        resolveRoomSendFence(room: string | GroupRef | undefined, explicitMinSnapshotVersion?: number): RoomSendFence;
    }
}

export class BrowserRallarMessageSender {
    public static readonly DEFAULT_MESSAGE_TTL_MS = 30_000;
    private readonly input: BrowserRallarMessageSender.Input;

    public constructor(input: BrowserRallarMessageSender.Input) {
        this.input = input;
    }

    /** A `world` send is the world broadcast its RTC leg refuses as unsupported: RTC carries room audiences only. */
    public async sendRtc<T>(
        input: RallarRtcSendInput<T>,
        channel: BrowserTypedChannelPolicy | undefined
    ): Promise<RallarMessageHandle> {
        throwIfMessageIssues(validateRtcSendNamesNoPeer(input));
        if (input.scope === 'world') {
            return await this.sendScoped({ send: input, carrier: 'rtc', channel, actions: toSendActions(input) });
        }
        const capture = toBrowserRtcCaptureIntent(input);
        return await this.sendRoomMessage({
            input,
            capture,
            target: this.resolveRtcMessageTarget(input, this.resolveRtcRoomAtCall(input)),
            carrier: 'rtc',
            canFallback: false,
            channel
        });
    }

    public async sendWs<T>(
        input: RallarWsSendInput<T>,
        channel: BrowserTypedChannelPolicy | undefined
    ): Promise<RallarMessageHandle> {
        return await this.sendScoped({ send: input, carrier: 'ws', channel, actions: toSendActions(input) });
    }

    /**
     * The browser's one place that sets `replyToMsgId`: a WS unicast to the requester's session on the `command`
     * purpose's delivery defaults, addressed by `toBrowserReplySendInput`.
     */
    public async sendReply<R>(
        request: ALMessage,
        payload: R,
        options: RallarMessageReplyOptions | undefined
    ): Promise<RallarMessageHandle> {
        return await this.sendScoped({
            send: toBrowserReplySendInput(request, payload, options),
            carrier: 'ws',
            channel: undefined,
            actions: toALReplyActions(request)
        });
    }

    private async sendScoped<T>(scoped: ScopedSend<T>): Promise<RallarMessageHandle> {
        const scopedMessage = this.resolveScopedMessage(scoped, this.resolveWsAudience(scoped.send));
        const atCall = this.openSendAtCall(scoped.send, scoped.channel, scopedMessage.resolved.roomRef);
        return await endEdgeOrderSendOnFailure(atCall.edgeOrderSend, this.deliverScopedMessage(scopedMessage, atCall));
    }

    private resolveScopedMessage<T>(scoped: ScopedSend<T>, wsAudience: ResolvedWsAudience<T>): ScopedMessageSend<T> {
        const { send } = scoped;
        const { room, resolved } = wsAudience;
        throwIfMessageIssues([
            ...this.input.inputValidator.validateWs(resolved),
            ...this.input.inputValidator.validateWsOrdering(resolved),
            ...validateBrowserPeerInput(send),
            ...validateRoomContext(send.contextId, resolved.roomRef)
        ]);
        return { scoped, capture: toBrowserRtcCaptureIntent(send), room, resolved };
    }

    private async deliverScopedMessage<T>(
        scopedMessage: ScopedMessageSend<T>,
        atCall: SendAtCall
    ): Promise<RallarMessageHandle> {
        const { scoped, capture, resolved } = scopedMessage;
        const { edgeOrderSend } = atCall;
        const { send, channel } = scoped;
        const context = await this.input.connect(capture.options);
        const rtcCapture = this.input.sessionDeliveries.readRtcCapture(context);
        const { serverPeerId } = context.middleware.webSocketQueueBox;
        throwIfMessageIssues([
            ...validateBrowserPeerServer({ peerId: send.peerId, strategy: 'ws', serverPeerId }),
            ...validateEdgeOrderPeer({ order: channel?.order, peerId: send.peerId, serverPeerId })
        ]);
        const payloadValidation = this.stampPayload(atCall.captured, edgeOrderSend, context);
        const message = this.createWsSendMessage({
            times: readBrowserServerMessageTimes(context.serverTime),
            resolved,
            room: scopedMessage.room,
            payloadValidation,
            session: this.input.requireSession(),
            channel,
            actions: scoped.actions
        });
        return this.startDelivery({
            requestedConfiguration: capture.requestedConfiguration,
            rtcCapture,
            context,
            carrier: scoped.carrier,
            message,
            canFallback: false,
            payloadIssues: payloadValidation.issues,
            channel,
            edgeOrderSend
        });
    }

    /**
     * A world send names no room even when its channel does; every room audience, principal and list included,
     * names its room or the default room; a send that names neither a room nor a scope reaches the sender's world.
     */
    private resolveWsAudience<T>(input: RallarWsSendInput<T>): ResolvedWsAudience<T> {
        const room = input.scope === 'world'
            ? undefined
            : input.roomRef ?? input.roomId ?? this.input.resolveDefaultRoom();
        const roomId = this.input.toRoomId(room);
        const scope = input.scope ?? (roomId ? 'room' : 'world');
        const roomRef = scope === 'world' ? undefined : this.input.resolveRoomRef(room);
        return { room, resolved: { input, scope, roomId, roomRef } };
    }

    /**
     * Only the WS server arbitrates a claim or passes a fast message on, so an exclusive or fast send, room- or
     * peer-addressed, and a world send go over WS under every strategy but `rtc`, which refuses them as unsupported. A send addressed to the server
     * goes over WS under `rtc-with-ws-fallback` too, and `rtc` refuses it. A granted channel's send, to the room, a
     * peer, a list or a principal, starts on RTC under `rtc` and `rtc-with-ws-fallback`, receipted or not, and the
     * carrier freezes and signs it; under `ws-then-rtc` it goes over WS.
     */
    public async sendTyped<T>(
        input: BrowserRallarMessageSender.TypedInput<T>,
        channel: BrowserTypedChannelPolicy | undefined
    ): Promise<RallarMessageHandle> {
        const strategy = input.strategy ?? 'rtc-with-ws-fallback';
        if (isBrowserWsOnlySend({ send: input, channel, strategy }) && strategy !== 'rtc') {
            return await this.sendWs(input, channel);
        }
        if (input.peerId !== undefined && strategy !== 'ws') {
            return strategy === 'ws-then-rtc'
                ? throwMessageValidationIssue(
                    '$.peerId',
                    'unsupported',
                    'A peer-addressed typed send on a members channel takes the ws, rtc or rtc-with-ws-fallback strategy.'
                )
                : await this.sendRtcPeer({ send: input, peerId: input.peerId, strategy }, channel);
        }
        if (input.scope === 'world' && strategy !== 'rtc') {
            return await this.sendWs(input, channel);
        }
        switch (strategy) {
            case 'ws':
                return await this.sendWs(input, channel);
            case 'rtc':
                return await this.sendRtc(input, channel);
            case 'ws-then-rtc':
                return await this.sendRoomWithFallback(input, 'ws', channel);
            case 'rtc-with-ws-fallback':
                return await this.sendRoomWithFallback(input, 'rtc', channel);
            default:
                return throwMessageValidationIssue(
                    '$.strategy',
                    'unsupported',
                    'Unsupported message transport strategy.'
                );
        }
    }

    private async sendRtcPeer<T>(
        peer: BrowserRtcPeerSend<T>,
        channel: BrowserTypedChannelPolicy | undefined
    ): Promise<RallarMessageHandle> {
        if (peer.strategy !== 'rtc-with-ws-fallback') {
            return await this.sendRtcPeerOnRtc(peer, channel);
        }
        return await this.sendFallbackPeer(peer, channel);
    }

    /**
     * Under the fallback strategy a send to the server is a WS send under the checks `ws` applies, in its room or out
     * of it (ruled 2026-12-09); only the connect names the server, so the choice waits for it. The send fixes its
     * payload and takes its position in the peer's stream at the call, as on every path, so a later send to that peer
     * on a path that waits for nothing still comes after it. A send to any other peer takes the RTC peer path and its
     * checks. Either route addresses the room, and the room's reference, its call read from the page: page state may
     * change while the connect is pending.
     */
    private async sendFallbackPeer<T>(
        peer: BrowserRtcPeerSend<T>,
        channel: BrowserTypedChannelPolicy | undefined
    ): Promise<RallarMessageHandle> {
        const rtcRoom = this.resolveRtcRoomAtCall(peer.send);
        const wsAudience = this.resolveWsAudience(peer.send);
        const atCall = this.openSendAtCall(peer.send, channel, rtcRoom.roomRef);
        return await endEdgeOrderSendOnFailure(
            atCall.edgeOrderSend,
            this.deliverFallbackPeer({ peer, channel, rtcRoom, wsAudience, atCall })
        );
    }

    private async deliverFallbackPeer<T>(call: FallbackPeerCall<T>): Promise<RallarMessageHandle> {
        const { peer, channel, rtcRoom, wsAudience, atCall } = call;
        const context = await this.input.connect(toBrowserRtcCaptureIntent(peer.send).options);
        if (context.middleware.webSocketQueueBox.serverPeerId !== peer.peerId) {
            const rtcPeerMessage = endEdgeOrderSendOnRefusal(
                atCall,
                () => this.resolveRtcPeerMessage(peer, channel, rtcRoom)
            );
            return await this.deliverRtcPeerMessage(rtcPeerMessage, atCall);
        }
        const scoped: ScopedSend<T> = { send: peer.send, carrier: 'ws', channel, actions: toSendActions(peer.send) };
        return await this.deliverScopedMessage(this.resolveScopedMessage(scoped, wsAudience), atCall);
    }

    private async sendRtcPeerOnRtc<T>(
        peer: BrowserRtcPeerSend<T>,
        channel: BrowserTypedChannelPolicy | undefined
    ): Promise<RallarMessageHandle> {
        const rtcPeerMessage = this.resolveRtcPeerMessage(peer, channel, this.resolveRtcRoomAtCall(peer.send));
        const atCall = this.openSendAtCall(peer.send, channel, rtcPeerMessage.resolved.roomRef);
        return await endEdgeOrderSendOnFailure(
            atCall.edgeOrderSend,
            this.deliverRtcPeerMessage(rtcPeerMessage, atCall)
        );
    }

    private resolveRtcPeerMessage<T>(
        peer: BrowserRtcPeerSend<T>,
        channel: BrowserTypedChannelPolicy | undefined,
        rtcRoom: RtcRoomAtCall
    ): RtcPeerMessageSend<T> {
        const target = this.resolveRtcMessageTarget(peer.send, rtcRoom);
        const resolved: ResolvedWsMessageInput<T> = {
            input: peer.send,
            scope: 'room',
            roomId: target.roomId,
            roomRef: target.roomRef
        };
        throwIfMessageIssues(validateBrowserRtcPeerSend({ peer, resolved, inputValidator: this.input.inputValidator }));
        return { peer, capture: toBrowserRtcCaptureIntent(peer.send), resolved, channel };
    }

    private async deliverRtcPeerMessage<T>(
        rtcPeerMessage: RtcPeerMessageSend<T>,
        atCall: SendAtCall
    ): Promise<RallarMessageHandle> {
        const { peer, capture, resolved, channel } = rtcPeerMessage;
        const { edgeOrderSend } = atCall;
        const context = await this.input.connect(capture.options);
        const rtcCapture = this.input.sessionDeliveries.readRtcCapture(context);
        const { serverPeerId } = context.middleware.webSocketQueueBox;
        throwIfMessageIssues([
            ...validateBrowserPeerServer({ peerId: peer.peerId, strategy: peer.strategy, serverPeerId }),
            ...validateEdgeOrderPeer({ order: channel?.order, peerId: peer.peerId, serverPeerId })
        ]);
        const payloadValidation = this.stampPayload(atCall.captured, edgeOrderSend, context);
        return this.startDelivery({
            requestedConfiguration: capture.requestedConfiguration,
            rtcCapture,
            context,
            carrier: 'rtc',
            message: createBrowserUnicastMessage({
                times: readBrowserServerMessageTimes(context.serverTime),
                creation: this.input.creation,
                resolved,
                peerId: peer.peerId,
                payload: parseCapturedPayload(payloadValidation),
                senderId: this.input.requireSession().sessionId,
                channel,
                laneTtlMs: BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS,
                actions: toSendActions(peer.send)
            }),
            canFallback: peer.strategy === 'rtc-with-ws-fallback',
            payloadIssues: payloadValidation.issues,
            channel,
            edgeOrderSend
        });
    }

    private async sendRoomWithFallback<T>(
        input: BrowserRallarMessageSender.TypedInput<T>,
        firstCarrier: 'rtc' | 'ws',
        channel: BrowserTypedChannelPolicy | undefined
    ): Promise<RallarMessageHandle> {
        const capture = toBrowserRtcCaptureIntent(input);
        const target = this.resolveRtcMessageTarget(input, this.resolveRtcRoomAtCall(input));
        throwIfMessageIssues(
            this.input.inputValidator.validateWs({
                input,
                scope: input.scope ?? 'room',
                roomId: target.roomId,
                roomRef: target.roomRef
            })
        );
        return await this.sendRoomMessage({
            input,
            capture,
            target,
            carrier: firstCarrier,
            canFallback: true,
            channel
        });
    }

    /**
     * The room message both carriers take, from its payload to its handle. An edge-ordered send takes its position
     * here, before the connect is awaited, and is stamped once the connect's clock can say which earlier sends are
     * over.
     */
    private async sendRoomMessage<T>(send: RoomMessageSend<T>): Promise<RallarMessageHandle> {
        const atCall = this.openSendAtCall(send.input, send.channel, send.target.roomRef);
        return await endEdgeOrderSendOnFailure(atCall.edgeOrderSend, this.deliverRoomMessage(send, atCall));
    }

    private async deliverRoomMessage<T>(send: RoomMessageSend<T>, atCall: SendAtCall): Promise<RallarMessageHandle> {
        const { input, capture, target, channel } = send;
        const { captured, edgeOrderSend } = atCall;
        const context = await this.input.connect(capture.options);
        const rtcCapture = this.input.sessionDeliveries.readRtcCapture(context);
        const payloadValidation = this.stampPayload(captured, edgeOrderSend, context);
        const message = toRoomFallbackMessage(
            this.createRtcMessage({
                times: readBrowserServerMessageTimes(context.serverTime),
                input,
                payloadValidation,
                target,
                session: this.input.requireSession(),
                channel
            }),
            input
        );
        return this.startDelivery({
            requestedConfiguration: capture.requestedConfiguration,
            rtcCapture,
            context,
            carrier: send.carrier,
            message,
            canFallback: send.canFallback,
            payloadIssues: payloadValidation.issues,
            channel,
            edgeOrderSend
        });
    }

    /** Wraps an edge-ordered send's payload with its stamp; the payload limit counts the wrapper. */
    private stampPayload(
        captured: CapturedMessagePayload,
        edgeOrderSend: EdgeOrderOpenSend | undefined,
        context: ApiMiddleware
    ): CapturedMessagePayload {
        if (edgeOrderSend === undefined) {
            return captured;
        }
        const serialized = toEdgeOrderWireJson(
            edgeOrderSend.stamp(readBrowserServerExpiryEpochMs(context.serverTime)),
            captured.serialized
        );
        return { serialized, issues: this.input.inputValidator.validateSerializedPayload(serialized) };
    }

    /** The one place a send fixes its payload and takes its edge-order position: at its call, before any await. */
    private openSendAtCall<T>(
        send: RallarWsSendInput<T>,
        channel: BrowserTypedChannelPolicy | undefined,
        roomRef: GroupRef | undefined
    ): SendAtCall {
        return {
            captured: this.capturePayload(send.payload),
            edgeOrderSend: this.input.edgeOrderStreams.openSend(toEdgeOrderChannelSend(send, channel, roomRef))
        };
    }

    private capturePayload<T>(payload: T): CapturedMessagePayload {
        const validation = this.input.inputValidator.readPayloadValidation(payload);
        throwIfMessageIssues(validation.issues.filter((issue) => issue.code !== 'payload-too-large'));
        if (validation.serialized === undefined) {
            throw new Error('Validated message payload is missing its serialized representation.');
        }
        return { serialized: validation.serialized, issues: validation.issues };
    }

    private startDelivery(start: BrowserDeliveryStart): RallarMessageHandle {
        const { channel, edgeOrderSend, ...leg } = start;
        const { message, publication } = toBrowserPublicationDelivery(leg.message, channel);
        const delivery: BrowserRallarMessageDispatch.Delivery = {
            ...leg,
            message,
            publication: toBrowserPublicationRequest({
                channel,
                publication,
                edgeOrderStreams: this.input.edgeOrderStreams,
                readNowMs: () => readBrowserServerExpiryEpochMs(leg.context.serverTime),
                validateSerializedPayload: (serialized) =>
                    this.input.inputValidator.validateSerializedPayload(serialized)
            }),
            access: resolveBrowserChannelAccess(channel),
            onStorageUnavailable: resolveBrowserStorageUnavailablePolicy(channel),
            admittedCopy: false
        };
        const { serverTime } = delivery.context;
        const handle = this.input.deliveries.open({
            message: delivery.message,
            carrier: delivery.carrier,
            rtcCapture: delivery.rtcCapture,
            readDeadlineEpochMs: () => serverTime.readWindow().right?.latestEpochMs
        });
        this.input.dispatch.send(delivery);
        edgeOrderSend?.observe(handle);
        return handle;
    }

    private resolveRtcMessageTarget<T>(
        input: RallarRtcSendInput<T>,
        rtcRoom: RtcRoomAtCall
    ): ResolvedRtcMessageTarget {
        const { room, roomRef } = rtcRoom;
        const roomId = this.input.toRoomId(room);
        const issues = [
            ...this.input.inputValidator.validateRtc(input, roomId),
            ...validateRoomContext(input.contextId, roomRef)
        ];
        if (!roomId) {
            issues.push({
                path: '$.roomId',
                code: 'missing-room',
                message: 'Cannot send RTC message: no current room.'
            });
        }
        if (!roomRef) {
            issues.push({
                path: '$.roomRef',
                code: 'missing-room-ref',
                message: 'Cannot send RTC message: no scoped room reference.'
            });
        }
        else {
            issues.push(...this.input.inputValidator.validateResolvedRoomRef(roomRef, '$.roomRef'));
        }
        if (!roomId || !roomRef || issues.length > 0) {
            throwRallarValidation(issues);
        }
        return { room, roomId, roomRef };
    }

    /** The one place an RTC send reads its room and the room's reference from the page; called before any await. */
    private resolveRtcRoomAtCall<T>(input: RallarRtcSendInput<T>): RtcRoomAtCall {
        const room = input.roomRef ?? input.roomId ?? this.input.resolveDefaultRoom() ??
            this.input.resolveCurrentRoomRef();
        return { room, roomRef: this.input.resolveRoomRef(room) };
    }

    private createWsSendMessage<T>(input: CreateWsMessageInput<T>): ALMessage {
        const peerId = input.resolved.input.peerId;
        if (peerId === undefined) {
            return this.createWsMessage(input);
        }
        return createBrowserUnicastMessage({
            times: input.times,
            creation: this.input.creation,
            resolved: input.resolved,
            peerId,
            payload: parseCapturedPayload(input.payloadValidation),
            senderId: input.session.sessionId,
            channel: input.channel,
            laneTtlMs: BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS,
            actions: input.actions
        });
    }

    private createWsMessage<T>(
        { times, resolved, room, payloadValidation, session, channel, actions }: CreateWsMessageInput<T>
    ): ALMessage {
        const { input, scope, roomId, roomRef } = resolved;
        const defaults = toBrowserMessageSendDefaults({
            send: input,
            channel,
            hasLogicalAudience: scope !== 'world',
            laneTtlMs: BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS
        });
        const route = newALRoute(
            input.topicId ?? input.typeId,
            input.contextId ?? roomId ?? scope,
            input.resourceId ?? this.input.creation.newResourceId()
        );
        const payload = parseCapturedPayload(payloadValidation);
        const options = { ...this.toWsBroadcastOptions(input, room, defaults), actions };
        if (scope !== 'principal') {
            const listed = { ...options, groupRef: roomRef, recipientPeerIds: input.recipientPeerIds };
            return this.input.creation.createBroadcast({
                ...times,
                senderId: session.sessionId,
                route,
                scope,
                typeId: input.typeId,
                resource: payload,
                options: listed
            });
        }
        const target = toPrincipalTarget(roomRef, input.principalId);
        return this.input.creation.createPrincipalBroadcast(
            {
                ...times,
                senderId: session.sessionId,
                route,
                target,
                typeId: input.typeId,
                resource: payload,
                options
            }
        );
    }

    private toWsBroadcastOptions<T>(
        input: RallarWsSendInput<T>,
        room: string | GroupRef | undefined,
        defaults: BrowserMessageSendDefaults
    ): ALBroadcastMessageBuilderOptions {
        return {
            exceptPeerIds: input.exceptPeerIds,
            ...(room
                ? this.input.resolveRoomSendFence(room, input.minSnapshotVersion)
                : { minSnapshotVersion: input.minSnapshotVersion }),
            ttlHops: input.ttlHops,
            ttlMs: defaults.ttlMs,
            reliability: defaults.reliability,
            ack: defaults.ack,
            ownership: input.ownership ?? 'shared',
            qos: defaults.qos,
            ordering: input.orderingKey === undefined ? undefined : { orderingKey: input.orderingKey, seq: input.seq },
            traceId: input.traceId
        };
    }

    private createRtcMessage<T>(
        { times, input, payloadValidation, target, session, channel }: CreateRtcMessageInput<T>
    ): ALMessage {
        const defaults = toBrowserMessageSendDefaults({
            send: input,
            channel,
            hasLogicalAudience: true,
            laneTtlMs: BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS
        });
        return this.input.creation.createMulticast(
            {
                ...times,
                senderId: session.sessionId,
                route: newALRoute(
                    input.topicId ?? input.typeId,
                    input.contextId ?? target.roomId,
                    input.resourceId ?? this.input.creation.newResourceId()
                ),
                groupRef: target.roomRef,
                typeId: input.typeId,
                resource: parseCapturedPayload(payloadValidation),
                options: {
                    ...this.input.resolveRoomSendFence(target.room, input.minSnapshotVersion),
                    ttlHops: input.ttlHops,
                    ttlMs: defaults.ttlMs,
                    seq: input.seq,
                    orderingKey: input.orderingKey ??
                        (input.seq === undefined ? undefined : toALGroupTargetKey(target.roomRef)),
                    reliability: defaults.reliability,
                    ack: defaults.ack,
                    ownership: input.ownership ?? 'shared',
                    qos: defaults.qos,
                    nextHopPeerIds: input.nextHopPeerIds,
                    overlayId: input.overlayId ?? toScopedOverlayId(target.roomRef),
                    fanoutLimit: input.fanoutLimit,
                    actions: toSendActions(input),
                    traceId: input.traceId
                }
            }
        );
    }
}

function toSendActions(send: Pick<RallarMessageSendBase<never>, 'corrId'>): ALActions | undefined {
    return send.corrId === undefined ? undefined : { corrId: send.corrId };
}

/**
 * A check that waits for the connect ends a refused send's position in the connect's own turn: a later send to the
 * same peer, resumed by the same connect, is then stamped with the hole and its receiver does not wait for it.
 */
function endEdgeOrderSendOnRefusal<R>(atCall: SendAtCall, check: () => R): R {
    try {
        return check();
    }
    catch (error) {
        atCall.edgeOrderSend?.end();
        throw error;
    }
}

/** The parser sees only the immutable JSON already accepted by the configured validator. */
function parseCapturedPayload(payload: CapturedMessagePayload): RallarMessagePayload {
    return JSON.parse(payload.serialized);
}

function throwIfMessageIssues(issues: readonly RallarValidationIssue[]): void {
    if (issues.length > 0) {
        throwRallarValidation(issues);
    }
}

function throwMessageValidationIssue(path: string, code: string, message: string): never {
    throwRallarValidation([{ path, code, message }]);
}
