import {
    AL_MESSAGE_ENVELOPE_VERSION,
    readALTargetGroupRef,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import type { ALNackReason } from '@shared/al-contracts/al-control.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { resolveALAdmittedRoomAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALMessageRejection } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { isALUnicastAddressedTo } from '@shared/al-contracts/is-al-unicast-addressed-to.ts';
import { isALFastMessage } from '@shared/al-contracts/publication/is-al-fast-message.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isReservedRallarWsTopicId, RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES } from '@shared/api/rallar-validation.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { isRallarServerWsCarriedTopic } from '@shared/api/ws-topic-policy/is-rallar-server-ws-carried-topic.ts';
import { isRallarServerWsOversizedPayload } from '@shared/api/ws-topic-policy/is-rallar-server-ws-oversized-payload.ts';
import { isRallarServerWsPayloadLimit } from '@shared/api/ws-topic-policy/is-rallar-server-ws-payload-limit.ts';
import { isRallarServerWsRefusedLivePublication } from '@shared/api/ws-topic-policy/is-rallar-server-ws-refused-live-publication.ts';
import type {
    RallarServerWsFanout,
    RallarServerWsSelector,
    RallarServerWsTopicDeclarations,
    RallarServerWsTopicPolicy
} from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsFastRefusal } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-fast-refusal.ts';
import { resolveRallarServerWsTopicFanout } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-topic-fanout.ts';
import { toRallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/to-rallar-server-ws-topic-policy.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { WsServerInboundAuthorization } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import type { LiveWsInboundReference } from '../../queue-pubsub/live-ws-notice.ts';
import {
    authorizeRallarServerWsIngress,
    computeAdmittedRallarServerWsMessage,
    computeRallarServerWsRetainedAudience,
    decodeRallarServerWsIngress,
    isMiddlewareOwnedMessage,
    readRallarServerWsRoomId,
    readRallarServerWsRoomRef,
    toRallarServerWsMessage,
    toRallarServerWsTopicMetadata
} from './decode-rallar-server-ws-ingress.ts';
import {
    assertRallarServerWsPublishInput,
    publishRallarServerWsMessage,
    type RallarServerWsPublication
} from './publish-rallar-server-ws-message.ts';
import { toRallarServerWsClientDeliveryPeerIds } from './rallar-server-ws-publication-audience.ts';
import type {
    RallarServerWsBroadcastOptions,
    RallarServerWsListener,
    RallarServerWsMessage,
    RallarServerWsMessageContext,
    RallarServerWsPayload,
    RallarServerWsProxyRule,
    RallarServerWsPublishInputDto,
    RallarServerWsPublishResult,
    RallarServerWsRoomAudience,
    RallarServerWsRouterOptions,
    RallarServerWsTopicDefinition
} from './rallar-server-ws-router-contracts.ts';
import { readRallarServerWsStatus, type RallarServerWsStatus } from './rallar-server-ws-status.ts';
import { RallarServerWsTopicRegistry } from './rallar-server-ws-topic-registry.ts';
import {
    republishRallarServerWsLiveCopy,
    type RallarServerWsLiveCopy,
    type RallarServerWsLiveCopyAuthorization
} from './republish-rallar-server-ws-live-copy.ts';
import { toRallarServerWsFirstLivePublication } from './to-rallar-server-ws-first-live-publication.ts';

const ROUTER_CALLBACK_ID = 'rallar-server-ws-router';

export namespace RallarServerWsRouter {
    export interface Ingress {
        readonly definition: RallarServerWsTopicDefinition<JsonWireValue> | undefined;
        readonly payload: JsonWireValue;
    }

    /** A message to authorize: a client's send carries the audience it was admitted to and its authenticated scope. */
    export interface IngressAuthorizationInput {
        readonly message: ALMessage;
        readonly groupRecipientPeerIds: readonly string[] | undefined;
        readonly inboundScope: StateScope | null | undefined;
        /** The member a resend's sender is judged as (D1); undefined for every first hand-on. */
        readonly resendSenderPrincipalId: string | undefined;
    }

    export interface AuthorizedIngress {
        readonly ingress: Ingress;
        readonly message: RallarServerWsMessage<JsonWireValue>;
        readonly context: RallarServerWsMessageContext;
        readonly audience: RallarServerWsRoomAudience | undefined;
        /** The principal the room authorizer admitted the sender as; undefined when it names none. */
        readonly senderPrincipalId: string | undefined;
    }

    export interface Rejection {
        readonly reason: ALNackReason;
        readonly code: ALMessageRejection['code'];
        readonly logMessage: string;
        readonly serverSnapshotVersion?: number;
    }

    export interface MessageProxyInput {
        readonly fanout: RallarServerWsFanout;
        readonly inboundScope: StateScope | null | undefined;
        readonly senderId: string;
    }

    /** A routed message's default fan-out: the topic's own, to the audience the message was admitted to. */
    export interface DefaultFanoutInput {
        /** The routed message as it was authorized: a client's send with its admitted audience and scope. */
        readonly ingress: IngressAuthorizationInput;
        readonly source: ALInboundMessageRuntime.Source | undefined;
        readonly fanout: RallarServerWsFanout;
        readonly audience: RallarServerWsRoomAudience | undefined;
        readonly senderPrincipalId: string | undefined;
    }

    export interface PublishAudience {
        readonly current: RallarServerWsRoomAudience | undefined;
        readonly admittedPeerIds: readonly string[] | undefined;
    }

    export interface PublishToFanoutInputDto {
        readonly message: ALMessage;
        readonly fanout: RallarServerWsFanout;
        readonly audience?: PublishAudience;
        readonly inboundScope?: StateScope | null;
        readonly origin?: 'server' | 'proxy' | 'admitted';
        readonly inbound?: LiveWsInboundReference;
        /** The session a proxy rule's result is published for; the message's own sender otherwise. */
        readonly senderId?: string;
        readonly producerId?: string;
    }
}

export class RallarServerWsRouter {
    private readonly registry: RallarServerWsTopicRegistry;
    private readonly sendNacks: boolean;
    private readonly defaultFanout: RallarServerWsFanout;
    /** Built once over the registry's live arrays: the ingress reads it per message and allocates nothing. */
    private readonly topicDeclarations: RallarServerWsTopicDeclarations;
    private readonly authorizeRoomMessage: RallarServerWsRouterOptions['authorizeRoomMessage'];
    private readonly readServerPublishAudience: RallarServerWsRouterOptions['readServerPublishAudience'];
    private readonly wakeOutbox: RallarServerWsRouterOptions['wakeOutbox'];
    private readonly livePublication: RallarServerWsRouterOptions['livePublication'];
    private readonly fastMessages: RallarServerWsRouterOptions['fastMessages'];
    private readonly service: WsQueueBoxServerService;
    private readonly nowEpochMs: () => number;
    /** The peer id the WS server answers as: the id clients address it by and its own publishes carry (D57, D58). */
    readonly serverPeerId: string;
    private installed = false;

    constructor(
        service: WsQueueBoxServerService,
        options: RallarServerWsRouterOptions
    ) {
        const maxPayloadBytes = options.maxPayloadBytes ?? RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES;
        assertAdvertisedPayloadLimit(maxPayloadBytes);
        this.service = service;
        this.serverPeerId = service.name;
        this.sendNacks = options.sendNacks ?? true;
        this.defaultFanout = options.defaultFanout ?? 'live-only';
        this.fastMessages = options.fastMessages;
        this.registry = new RallarServerWsTopicRegistry({
            grantedTopics: options.grantedTopics,
            defaultFanout: this.defaultFanout,
            deliversFast: options.fastMessages !== undefined
        });
        this.topicDeclarations = {
            defaultFanout: this.defaultFanout,
            allowImplicitUserTopics: options.allowImplicitUserTopics ?? true,
            topics: this.registry.topics,
            proxyRoutes: this.registry.proxyRoutes,
            maxPayloadBytes
        };
        this.authorizeRoomMessage = options.authorizeRoomMessage;
        this.readServerPublishAudience = options.readServerPublishAudience;
        this.wakeOutbox = options.wakeOutbox;
        this.livePublication = options.livePublication;
        this.nowEpochMs = options.nowEpochMs ?? Date.now;
    }

    install(): this {
        if (this.installed) {
            throw new Error('Rallar server websocket router is already installed.');
        }
        this.service.authorizeInboundMessagesWith({
            sendNacks: this.sendNacks,
            authorize: async (message) => await this.authorizeBeforeAdmission(message)
        });
        this.service.onLiveResendDueDo(async (resend) =>
            await republishRallarServerWsLiveCopy({
                resend,
                readAudience: async (message, source, resendSenderPrincipalId) =>
                    (await this.readAuthorizedIngress({
                        message,
                        groupRecipientPeerIds: source.groupRecipientPeerIds,
                        inboundScope: source.authenticatedScope,
                        resendSenderPrincipalId
                    })).fold<RallarServerWsLiveCopyAuthorization>(
                        () => ({ authorized: false }),
                        (authorized) => ({ authorized: true, audience: authorized.audience })
                    ),
                publish: async (copy) => await this.publishLiveCopy(copy),
                nowEpochMs: this.nowEpochMs()
            })
        );
        this.service.onAnyInboxMessageDo(ROUTER_CALLBACK_ID, {
            onMessage: async (message, entry, context) =>
                await this.route(
                    computeAdmittedRallarServerWsMessage(message, entry.audit.expiryTs.epochMilliseconds),
                    context.source
                )
        });
        this.service.onFastMessageDo({
            onMessage: async (message, scope) => await this.deliverFastMessage(message, scope)
        });
        this.installed = true;
        return this;
    }

    defineTopic<T extends RallarServerWsPayload>(
        definition: RallarServerWsTopicDefinition<T>
    ): this {
        this.registry.define(definition);
        return this;
    }

    removeTopic(selector: RallarServerWsSelector): boolean {
        return this.registry.remove(selector);
    }

    on<T extends RallarServerWsPayload>(
        selector: RallarServerWsSelector,
        listener: RallarServerWsListener<T>
    ): () => boolean {
        return this.registry.subscribe(selector, listener);
    }

    proxy<T extends RallarServerWsPayload>(rule: RallarServerWsProxyRule<T>): () => boolean {
        return this.registry.addProxy(rule);
    }

    async publish(input: RallarServerWsPublishInputDto): Promise<RallarServerWsPublishResult> {
        assertRallarServerWsPublishInput(input);
        const publication = await this.publishToFanout({
            message: input.message,
            fanout: input.fanout ?? this.defaultFanout,
            inboundScope: input.scope,
            origin: 'server',
            producerId: input.producerId
        });
        return publication.result;
    }

    /** The topic policy a client reads before it sends: the declarations and defaults in force at this call. */
    getTopicPolicy(): RallarServerWsTopicPolicy {
        return toRallarServerWsTopicPolicy(this.topicDeclarations);
    }

    status(): RallarServerWsStatus {
        return readRallarServerWsStatus(this.service);
    }

    async route(message: ALMessage, source?: ALInboundMessageRuntime.Source): Promise<void> {
        if (isMiddlewareOwnedMessage(message)) {
            return;
        }
        const ingressInput = toRoutedIngressInput(message, source);
        const admitted = await this.readAuthorizedIngress(ingressInput);
        if (admitted.left) {
            this.reject(message, admitted.left);
            return;
        }
        const { ingress, message: serverMessage, context, audience, senderPrincipalId } = admitted.right!;
        await this.registry.notifyListeners(serverMessage, context);
        const topicFanout = resolveRallarServerWsTopicFanout(ingress.definition, this.defaultFanout);
        const suppressDefaultFanout = await this.registry.dispatchProxyRules({
            message: serverMessage,
            context,
            topicFanout,
            publish: async (targetMessage, fanout) =>
                (await this.publishToFanout({
                    message: targetMessage,
                    fanout,
                    inboundScope: ingressInput.inboundScope,
                    origin: 'proxy',
                    senderId: message.id.senderId
                })).result
        });
        if (!suppressDefaultFanout && this.publishesTopicFanout(message)) {
            await this.publishDefaultFanout({
                ingress: ingressInput,
                source,
                fanout: topicFanout,
                audience,
                senderPrincipalId
            });
        }
    }

    /** The topic's own fan-out of a routed message, then reported to the live resend as its first publication. */
    private async publishDefaultFanout(input: RallarServerWsRouter.DefaultFanoutInput): Promise<void> {
        const { ingress, source, fanout, audience, senderPrincipalId } = input;
        const { message, groupRecipientPeerIds, inboundScope } = ingress;
        const publication = await this.publishToFanout({
            message,
            fanout,
            audience: {
                current: audience,
                admittedPeerIds: groupRecipientPeerIds === undefined
                    ? undefined
                    : toRallarServerWsClientDeliveryPeerIds(message, groupRecipientPeerIds)
            },
            inboundScope,
            origin: 'admitted',
            inbound: source?.kind === 'ws-client' ? this.toInboundReference(message) : undefined
        });
        this.service.scheduleLiveResend(toRallarServerWsFirstLivePublication({
            publication,
            source,
            senderPrincipalId,
            topic: this.registry.resolveAccess(message),
            livePublication: this.livePublication
        }));
    }

    /** A resend goes out on the live-only fan-out like the first hand-on, with no handler and no proxy rule. */
    private async publishLiveCopy(copy: RallarServerWsLiveCopy): Promise<RallarServerWsPublication> {
        return await this.publishToFanout({
            message: copy.message,
            fanout: 'live-only',
            audience: { current: copy.audience, admittedPeerIds: copy.recipientPeerIds },
            inboundScope: copy.source.authenticatedScope,
            origin: 'admitted',
            inbound: this.toInboundReference(copy.message)
        });
    }

    /** The key a receiving instance reads a client's stored send by, when its notice is too large to carry it. */
    private toInboundReference(message: ALMessage): LiveWsInboundReference {
        return {
            namespace: this.service.getInboundNamespace(),
            reference: { senderId: message.id.senderId, msgId: message.id.msgId }
        };
    }

    /**
     * The recipients are served first; what subscribed to the topic here runs after that and is not waited for, so a slow
     * or failing listener costs no recipient anything (D1251).
     */
    private async deliverFastMessage(message: ALMessage, scope: StateScope): Promise<void> {
        const isAdmitted = await this.fastMessages?.accept(message, scope) === true;
        if (isAdmitted && this.registry.hasListener(message)) {
            void this.notifyFastListeners(message, scope).catch((error) =>
                console.error('A listener of a fast message failed:', toError(error))
            );
        }
    }

    private async notifyFastListeners(message: ALMessage, scope: StateScope): Promise<void> {
        const decoded = decodeRallarServerWsIngress(message);
        if (decoded.kind === 'decoded') {
            await this.registry.notifyListeners(
                toRallarServerWsMessage(decoded.value, message, this.nowEpochMs()),
                this.toMessageContext(this.registry.find(message), message, scope)
            );
        }
    }

    /**
     * What the message and its topic say by themselves. The room is asked by the delivery, which remembers it, so no
     * room is read here.
     */
    private authorizeFastMessage(message: ALMessage): WsServerInboundAuthorization {
        const rejection = isMiddlewareOwnedMessage(message)
            ? {
                code: 'unsupported' as const,
                reason: 'unsupported' as const,
                logMessage: `Rejected a fast message on a topic or type of the platform: ${message.route.topicId}`
            }
            : this.decodeIngress(message).left;
        return rejection === undefined ? { authorized: true } : this.toRefusedAuthorization(rejection);
    }

    private toRefusedAuthorization(rejection: RallarServerWsRouter.Rejection): WsServerInboundAuthorization {
        return {
            authorized: false,
            reason: rejection.reason,
            rejectionCode: rejection.code,
            logMessage: rejection.logMessage,
            sendNack: this.sendNacks,
            serverSnapshotVersion: rejection.serverSnapshotVersion
        };
    }

    private async authorizeBeforeAdmission(message: ALMessage): Promise<WsServerInboundAuthorization> {
        if (isALFastMessage(message)) {
            return this.authorizeFastMessage(message);
        }
        if (isMiddlewareOwnedMessage(message)) {
            return message.proof === undefined ? { authorized: true } : {
                authorized: false,
                reason: 'unauthorized',
                rejectionCode: 'unauthorized',
                logMessage: 'A sender publication proof requires room authorization.',
                sendNack: this.sendNacks
            };
        }
        const admitted = await this.readAuthorizedIngress({
            message,
            groupRecipientPeerIds: undefined,
            inboundScope: undefined,
            resendSenderPrincipalId: undefined
        });
        if (admitted.left) {
            return this.toRefusedAuthorization(admitted.left);
        }
        const audience = admitted.right!.audience;
        return audience === undefined ? { authorized: true } : {
            authorized: true,
            roomAudience: {
                recipientPeerIds: resolveALAdmittedRoomAudience(
                    message,
                    audience.sessions.map((session) => session.sessionId)
                ),
                snapshotVersion: audience.snapshotVersion
            }
        };
    }

    private async readAuthorizedIngress(
        input: RallarServerWsRouter.IngressAuthorizationInput
    ): Promise<Either<RallarServerWsRouter.Rejection, RallarServerWsRouter.AuthorizedIngress>> {
        const { message, groupRecipientPeerIds, inboundScope } = input;
        const decoded = this.decodeIngress(message);
        if (decoded.left) {
            return Either.ofLeft(decoded.left);
        }
        const ingress = decoded.right!;
        const context = this.toMessageContext(ingress.definition, message, inboundScope);
        const authorization = await authorizeRallarServerWsIngress({
            message,
            definition: ingress.definition,
            topic: this.registry.resolveAccess(message),
            senderId: message.id.senderId,
            authorizeRoomMessage: this.authorizeRoomMessage,
            resendSenderPrincipalId: input.resendSenderPrincipalId
        });
        if (!authorization.authorized) {
            return Either.ofLeft({
                code: 'unauthorized',
                reason: authorization.reason,
                logMessage: authorization.logMessage,
                serverSnapshotVersion: authorization.serverSnapshotVersion
            });
        }
        const topic = await this.authorizeTopicMessage(message, ingress, context);
        if (topic.left) {
            return Either.ofLeft(topic.left);
        }
        const audience = computeRallarServerWsRetainedAudience(authorization.audience, groupRecipientPeerIds);
        return Either.ofRight({
            ingress,
            message: topic.right!,
            context,
            audience,
            senderPrincipalId: authorization.senderPrincipalId
        });
    }

    private decodeIngress(message: ALMessage): Either<RallarServerWsRouter.Rejection, RallarServerWsRouter.Ingress> {
        const definition = this.registry.find(message);
        const rejection = this.resolveIngressRejection(message, definition);
        if (rejection) {
            return Either.ofLeft(rejection);
        }
        const decoded = decodeRallarServerWsIngress(message);
        if (decoded.kind === 'invalid-json') {
            return Either.ofLeft({
                code: 'malformed',
                reason: 'no-route',
                logMessage: `Rejected Rallar server WS message with invalid JSON payload: ${message.route.topicId}`
            });
        }
        return Either.ofRight({ definition, payload: decoded.value });
    }

    private resolveIngressRejection(
        message: ALMessage,
        definition: RallarServerWsTopicDefinition<JsonWireValue> | undefined
    ): RallarServerWsRouter.Rejection | undefined {
        const topicRejection = this.resolveTopicRejection(message, definition);
        if (topicRejection) {
            return topicRejection;
        }
        if (!message.targets) {
            return {
                code: 'malformed',
                reason: 'no-route',
                logMessage: `Rejected Rallar server WS message without targets: ${message.route.topicId}`
            };
        }
        if (isRallarServerWsOversizedPayload(this.topicDeclarations, message)) {
            return {
                code: 'oversized',
                reason: 'overloaded',
                logMessage: `Rejected oversized Rallar server WS payload: ${message.route.topicId}`
            };
        }
        return this.resolveFanoutRejection(message);
    }

    /**
     * A reserved topic, an unknown one, and a granted topic's publication whose targets name no room `GroupRef` are
     * refused by topic, before the scope rule and any room authorization. The page also asks the granted refusal before
     * the scope rule, but after the payload limit, so an oversized roomless send on a granted topic reads `oversized` at
     * the page and `unsupported` here.
     */
    private resolveTopicRejection(
        message: ALMessage,
        definition: RallarServerWsTopicDefinition<JsonWireValue> | undefined
    ): RallarServerWsRouter.Rejection | undefined {
        if (isReservedRallarWsTopicId(message.route.topicId)) {
            return {
                code: 'unauthorized',
                reason: 'unauthorized',
                logMessage: `Rejected reserved Rallar WS topic: ${message.route.topicId}`
            };
        }
        if (!isRallarServerWsCarriedTopic(this.topicDeclarations, message)) {
            return {
                code: 'unsupported',
                reason: 'no-route',
                logMessage: `Rejected unknown WS topic: ${message.route.topicId}`
            };
        }
        if (definition?.participation === 'granted' && readALTargetGroupRef(message) === undefined) {
            return {
                code: 'unsupported',
                reason: 'unsupported',
                logMessage: `Rejected a granted WS topic publication that names no room: ${message.route.topicId}`
            };
        }
        return undefined;
    }

    /**
     * A live publication never enters an outbox (D482): the server refuses it by the shared topic-policy rule.
     * Like the reserved, unknown and oversized refusals it runs in `decodeIngress`, before authorization, so an
     * unauthorised sender's live publication on an outbox topic is told `unsupported`. A fast message its topic or its own
     * settings do not let pass is refused here in the same way (D1425).
     */
    private resolveFanoutRejection(message: ALMessage): RallarServerWsRouter.Rejection | undefined {
        const fastRefusal = resolveRallarServerWsFastRefusal(this.topicDeclarations, message, this.serverPeerId);
        if (fastRefusal !== undefined) {
            return { code: 'unsupported', reason: 'unsupported', logMessage: fastRefusal };
        }
        return isRallarServerWsRefusedLivePublication(this.topicDeclarations, message, this.serverPeerId)
            ? {
                code: 'unsupported',
                reason: 'unsupported',
                logMessage:
                    `Rejected a volatile best-effort publication on an outbox WS topic: ${message.route.topicId}`
            }
            : undefined;
    }

    private async authorizeTopicMessage(
        message: ALMessage,
        admitted: RallarServerWsRouter.Ingress,
        context: RallarServerWsMessageContext
    ): Promise<Either<RallarServerWsRouter.Rejection, RallarServerWsMessage<JsonWireValue>>> {
        const definition = admitted.definition;
        if (definition?.validate && !await definition.validate(admitted.payload, context)) {
            return Either.ofLeft({
                code: 'malformed',
                reason: 'no-route',
                logMessage:
                    `Rejected schema-invalid Rallar server WS payload: ${message.route.topicId}/${message.payload.typeId}`
            });
        }
        const serverMessage = toRallarServerWsMessage(admitted.payload, message, this.nowEpochMs());
        if (definition?.authorize && !await definition.authorize(serverMessage, context)) {
            return Either.ofLeft({
                code: 'unauthorized',
                reason: 'unauthorized',
                logMessage: `Rejected policy-unauthorised Rallar server WS topic: ${message.route.topicId}`
            });
        }
        return Either.ofRight(serverMessage);
    }

    /** The router's own publications learn whether the notice transport threw; every caller outside is told the result. */
    private async publishToFanout(
        input: RallarServerWsRouter.PublishToFanoutInputDto
    ): Promise<RallarServerWsPublication> {
        const { message, fanout, audience, inboundScope } = input;
        return await publishRallarServerWsMessage({
            service: this.service,
            message,
            fanout,
            definition: this.registry.find(message),
            topic: this.registry.resolveAccess(message),
            senderId: input.senderId ?? message.id.senderId,
            producerId: input.producerId,
            audience: audience?.current,
            admittedPeerIds: audience?.admittedPeerIds,
            inboundScope,
            nowEpochMs: this.nowEpochMs(),
            wakeOutbox: this.wakeOutbox,
            livePublication: this.livePublication,
            readServerPublishAudience: this.readServerPublishAudience,
            inbound: input.inbound,
            origin: input.origin,
            authorizeRoomMessage: this.authorizeRoomMessage
        });
    }

    private toMessageContext(
        definition: RallarServerWsTopicDefinition<JsonWireValue> | undefined,
        message: ALMessage,
        inboundScope?: StateScope | null
    ): RallarServerWsMessageContext {
        return {
            service: this.service,
            definition: definition
                ? toRallarServerWsTopicMetadata(definition)
                : undefined,
            roomId: readRallarServerWsRoomId(message),
            roomRef: readRallarServerWsRoomRef(message),
            senderId: message.id.senderId,
            authenticatedScope: inboundScope ?? undefined,
            proxy: this.toMessageProxy({
                fanout: resolveRallarServerWsTopicFanout(definition, this.defaultFanout),
                inboundScope,
                senderId: message.id.senderId
            })
        };
    }

    /** A unicast addressed to the server ends at its handlers: the server is its recipient (D57 as applied). */
    private publishesTopicFanout(message: ALMessage): boolean {
        return !isALUnicastAddressedTo(message, this.serverPeerId);
    }

    private toMessageProxy(
        { fanout, inboundScope, senderId }: RallarServerWsRouter.MessageProxyInput
    ): RallarServerWsMessageContext['proxy'] {
        const publish = async (
            message: ALMessage,
            selectedFanout: RallarServerWsFanout | undefined,
            scope: StateScope | null | undefined
        ) => (await this.publishToFanout({
            message,
            fanout: selectedFanout ?? fanout,
            inboundScope: scope,
            origin: 'proxy',
            senderId
        })).result;
        return {
            toTargets: async (targetMessage, selectedFanout) =>
                await publish(targetMessage, selectedFanout, inboundScope),
            toPeer: async (input) =>
                await publish(
                    { ...input.message, targets: { mode: 'unicast', toPeerId: input.peerId } },
                    input.fanout,
                    input.scope
                ),
            toRoom: async (roomRef, targetMessage, options) =>
                await publish(toRoomProxyMessage(roomRef, targetMessage, options), options?.fanout, inboundScope),
            toAll: async (targetMessage, options) =>
                await publish(toAllProxyMessage(targetMessage, options), options?.fanout, inboundScope)
        };
    }

    private reject(
        message: ALMessage,
        rejection: RallarServerWsRouter.Rejection
    ): void {
        console.warn(rejection.logMessage);
        if (!this.sendNacks) {
            return;
        }
        try {
            const nack = toRallarServerWsRejectionNack(message, rejection, {
                serverPeerId: this.service.name,
                nackMsgId: crypto.randomUUID(),
                observedAtEpochMs: this.nowEpochMs()
            });
            if (this.service.sendToTargets(nack) === 0) {
                console.warn(`Could not send WS NACK to ${message.id.senderId} for ${message.id.msgId}`);
            }
        }
        catch (error) {
            console.warn(
                `Failed to send WS NACK to ${message.id.senderId} for ${message.id.msgId}`,
                toError(error)
            );
        }
    }
}

/** The server's own stamp on a NACK it answers a refused message with. */
interface RallarServerWsNackStamp {
    readonly serverPeerId: string;
    readonly nackMsgId: string;
    readonly observedAtEpochMs: number;
}

/** The topic policy advertises the router's own payload limit, so the limit needs a JSON form a page decodes. */
function assertAdvertisedPayloadLimit(maxPayloadBytes: number): void {
    if (!isRallarServerWsPayloadLimit(maxPayloadBytes)) {
        throw new Error(
            `Rallar server WS router maxPayloadBytes must be a finite number of bytes at or above 0: ${maxPayloadBytes}`
        );
    }
}

/** The NACK the server answers a refused message's origin with, naming the refusal's reason. */
function toRallarServerWsRejectionNack(
    message: ALMessage,
    rejection: RallarServerWsRouter.Rejection,
    { serverPeerId, nackMsgId, observedAtEpochMs }: RallarServerWsNackStamp
): ALMessage {
    return newALNackControlMessage(
        {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: nackMsgId,
            senderId: serverPeerId,
            ts: observedAtEpochMs,
            traceId: message.id.traceId
        },
        {
            fromPeerId: serverPeerId,
            toPeerId: message.id.senderId,
            logicalRecipientPeerId: serverPeerId,
            originPeerId: message.id.senderId,
            msgId: message.id.msgId,
            reason: rejection.reason,
            observedAtEpochMs,
            ...(rejection.serverSnapshotVersion === undefined
                ? {}
                : { serverSnapshotVersion: rejection.serverSnapshotVersion }),
            proof: null
        }
    );
}

/** A proxy rule's room broadcast: the room's route and targets, less the peers the rule leaves out. */
function toRoomProxyMessage(
    roomRef: GroupRef,
    message: ALMessage,
    options: RallarServerWsBroadcastOptions | undefined
): ALMessage {
    return {
        ...message,
        route: { ...message.route, contextId: roomRef.groupId },
        targets: { mode: 'broadcast', scope: 'room', groupRef: roomRef, exceptPeerIds: options?.exceptPeerIds }
    };
}

/** A proxy rule's broadcast to every session, less the peers the rule leaves out. */
function toAllProxyMessage(message: ALMessage, options: RallarServerWsBroadcastOptions | undefined): ALMessage {
    return { ...message, targets: { mode: 'broadcast', scope: 'all', exceptPeerIds: options?.exceptPeerIds } };
}

/** A routed message's first hand-on: a client's send is authorized against the audience and scope it was admitted with. */
function toRoutedIngressInput(
    message: ALMessage,
    source: ALInboundMessageRuntime.Source | undefined
): RallarServerWsRouter.IngressAuthorizationInput {
    const client = source?.kind === 'ws-client' ? source : undefined;
    return {
        message,
        groupRecipientPeerIds: client?.groupRecipientPeerIds,
        inboundScope: client?.authenticatedScope,
        resendSenderPrincipalId: undefined
    };
}
