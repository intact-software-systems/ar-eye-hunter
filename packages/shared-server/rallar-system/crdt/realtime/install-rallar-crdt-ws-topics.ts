import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALEventRoute, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { validateALMessageResourceLimits } from '@shared/al-contracts/al-message-resource-limits.ts';
import {
    evaluateRallarCrdtFeaturePolicy,
    RALLAR_CRDT_APP_TOPIC_ID,
    RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
    RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID,
    RALLAR_CRDT_ROOM_TOPIC_ID,
    RALLAR_CRDT_SYNC_REQUEST_TYPE_ID,
    RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    toRallarCrdtDocumentKey,
    type RallarCrdtCatchUpRequestEnvelope,
    type RallarCrdtCatchUpResponseEnvelope,
    type RallarCrdtSyncRequestEnvelope,
    type RallarCrdtSyncResponseEnvelope,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';

import type {
    RallarServerWsListener,
    RallarServerWsMessage,
    RallarServerWsMessageContext,
    RallarServerWsPayload,
    RallarServerWsProxyRule,
    RallarServerWsTopicDefinition
} from '../../websocket/router/rallar-server-ws-router-contracts.ts';
import { readRallarCrdtCatchUpResponse } from '../persistence/read-rallar-crdt-catch-up-response.ts';
import { computeRallarCrdtCatchUpMessage } from './compute-rallar-crdt-catch-up-message.ts';
import {
    RALLAR_CRDT_SERVER_DEFAULT_MAX_SYNC_BYTES,
    toRallarCrdtServerMaxUpdateBytes,
    type RallarCrdtServerAcceptedEnvelope,
    type RallarCrdtServerEnvelopeKind,
    type RallarCrdtServerTopicBridge,
    type RallarCrdtServerTopicBridgeOptions,
    type RallarCrdtServerTopicScope,
    type RallarCrdtServerTrustedMetadata,
    type RallarCrdtServerWsTopicInstaller
} from './rallar-crdt-server-contracts.ts';
import { validateRallarCrdtServerLiveEnvelope } from './validate-rallar-crdt-server-live-envelope.ts';

const LOGGED_DOCUMENT_KEY_CHARACTERS = 200;

interface RallarCrdtEnvelopeByKind {
    readonly update: RallarCrdtUpdateEnvelope;
    readonly 'sync-request': RallarCrdtSyncRequestEnvelope;
    readonly 'sync-response': RallarCrdtSyncResponseEnvelope;
    readonly 'catch-up-request': RallarCrdtCatchUpRequestEnvelope;
    readonly 'catch-up-response': RallarCrdtCatchUpResponseEnvelope;
}

interface RallarCrdtAcceptedEnvelope<K extends RallarCrdtServerEnvelopeKind> {
    readonly kind: K;
    readonly envelope: RallarCrdtEnvelopeByKind[K];
    readonly trusted: RallarCrdtServerTrustedMetadata;
    readonly raw: ALMessage;
}

type RallarCrdtAcceptedEnvelopeByKind<K extends RallarCrdtServerEnvelopeKind> = K extends RallarCrdtServerEnvelopeKind ?
    RallarCrdtAcceptedEnvelope<K> :
    never;

const PEER_ENVELOPE_KINDS = ['sync-request', 'sync-response', 'catch-up-response'] as const;

export function installRallarCrdtWsTopics(
    ws: RallarCrdtServerWsTopicInstaller,
    options: RallarCrdtServerTopicBridgeOptions = {}
): RallarCrdtServerTopicBridge {
    const definitions = [
        createRallarCrdtTopicDefinition({ kind: 'update', topicScope: 'room', options }),
        createRallarCrdtTopicDefinition({ kind: 'sync-request', topicScope: 'room', options }),
        createRallarCrdtTopicDefinition({ kind: 'sync-response', topicScope: 'room', options }),
        createRallarCrdtTopicDefinition({ kind: 'catch-up-request', topicScope: 'room', options }),
        createRallarCrdtTopicDefinition({ kind: 'catch-up-response', topicScope: 'room', options }),
        createRallarCrdtTopicDefinition({ kind: 'update', topicScope: 'app', options }),
        createRallarCrdtTopicDefinition({ kind: 'sync-request', topicScope: 'app', options }),
        createRallarCrdtTopicDefinition({ kind: 'sync-response', topicScope: 'app', options }),
        createRallarCrdtTopicDefinition({ kind: 'catch-up-request', topicScope: 'app', options }),
        createRallarCrdtTopicDefinition({ kind: 'catch-up-response', topicScope: 'app', options })
    ];
    definitions.forEach((definition) => ws.defineTopic(definition));
    PEER_ENVELOPE_KINDS.forEach((kind) => ws.proxy(createPrincipalPeerRelayRule(kind, options)));

    const shouldInstallHandlers = options.onAcceptedEnvelope || options.logRepository || options.mutationIngress;
    if (shouldInstallHandlers) {
        definitions.forEach((definition) =>
            ws.on(
                {
                    topicId: definition.topicId,
                    typeId: definition.typeId
                },
                createAcceptedEnvelopeListener(options)
            )
        );
    }

    return {
        topicIds: [RALLAR_CRDT_ROOM_TOPIC_ID, RALLAR_CRDT_APP_TOPIC_ID],
        definitions
    };
}

interface CreateRallarCrdtTopicDefinitionInput {
    readonly kind: RallarCrdtServerEnvelopeKind;
    readonly topicScope: RallarCrdtServerTopicScope;
    readonly options: RallarCrdtServerTopicBridgeOptions;
}

function createRallarCrdtTopicDefinition(
    input: CreateRallarCrdtTopicDefinitionInput
): RallarServerWsTopicDefinition<JsonWireValue> {
    const typeId = toTypeId(input.kind);
    const maxPayloadBytes = input.kind === 'update'
        ? toRallarCrdtServerMaxUpdateBytes(input.options)
        : (input.options.maxSyncBytes ?? RALLAR_CRDT_SERVER_DEFAULT_MAX_SYNC_BYTES);

    return {
        topicId: toTopicId(input.topicScope),
        typeId,
        scope: input.topicScope,
        participation: 'members',
        maxPayloadBytes,
        fanout: input.kind === 'update' || (input.kind === 'catch-up-request' && input.options.logRepository)
            ? 'none'
            : (input.options.fanout ?? 'live-only'),
        validate: (value, context) =>
            validateRallarCrdtServerLiveEnvelope({
                kind: input.kind,
                topicScope: input.topicScope,
                value,
                context: {
                    topicId: context.definition?.topicId ?? toTopicId(input.topicScope),
                    typeId,
                    roomId: context.roomId,
                    roomRef: context.roomRef
                },
                options: input.options
            }).valid,
        authorize: input.options.authorizeDocument || input.options.policies?.length
            ? async (message, context) =>
                await authorizeAcceptedEnvelope({
                    kind: input.kind,
                    message,
                    context,
                    options: input.options
                })
            : undefined
    };
}

/** A principal document's peer frames go to its principal's sessions; the topic admits them from that principal alone. */
function createPrincipalPeerRelayRule(
    kind: typeof PEER_ENVELOPE_KINDS[number],
    options: RallarCrdtServerTopicBridgeOptions
): RallarServerWsProxyRule<JsonWireValue> {
    return {
        from: { topicId: RALLAR_CRDT_APP_TOPIC_ID, typeId: toTypeId(kind) },
        authorize: (message, context) =>
            toAcceptedEnvelope(kind, message, context).envelope.document.scope === 'principal',
        targets: async (message, context) => {
            const { envelope, trusted } = toAcceptedEnvelope(kind, message, context);
            const principalId = await options.readSenderPrincipalId?.(trusted);
            if (
                context.authenticatedScope === undefined || principalId === undefined ||
                principalId !== envelope.document.principalId
            ) {
                throw new TypeError('The principal of a relayed CRDT document is not its sender.');
            }
            return {
                mode: 'broadcast',
                scope: 'principal',
                principalRef: { ...context.authenticatedScope, principalId },
                exceptPeerIds: [trusted.senderId]
            };
        },
        suppressDefaultFanout: true
    };
}

function createAcceptedEnvelopeListener(
    options: RallarCrdtServerTopicBridgeOptions
): RallarServerWsListener<JsonWireValue> {
    return async (message, context) => {
        const kind = toEnvelopeKind(message.raw.payload.typeId);
        if (!kind) {
            return;
        }

        const accepted = toAcceptedEnvelope(kind, message, context);
        if (accepted.kind === 'update' && options.mutationIngress) {
            await options.mutationIngress.enqueueUpdate(accepted);
        }
        else if (accepted.kind === 'catch-up-request' && options.logRepository) {
            await respondToDurableCatchUpRequest({ accepted, context, options });
        }

        await options.onAcceptedEnvelope?.(accepted);
    };
}

interface RespondToDurableCatchUpRequestInput {
    readonly accepted: Extract<RallarCrdtServerAcceptedEnvelope, { kind: 'catch-up-request'; }>;
    readonly context: RallarServerWsMessageContext;
    readonly options: RallarCrdtServerTopicBridgeOptions;
}

async function respondToDurableCatchUpRequest(
    input: RespondToDurableCatchUpRequestInput
): Promise<void> {
    const repository = input.options.logRepository;
    const scope = input.context.authenticatedScope;
    if (!repository || scope === undefined) {
        return;
    }

    const response = await readRallarCrdtCatchUpResponse({
        repository,
        request: input.accepted.envelope,
        now: Date.now
    });
    const message = computeRallarCrdtCatchUpMessage({
        response,
        toMessage: (resource) =>
            newALUnicastMessage({
                createdAtEpochMs: response.createdAtEpochMs,
                senderId: input.context.service.name,
                toPeerId: input.context.senderId,
                route: newALEventRoute(
                    input.accepted.raw.route.topicId,
                    input.accepted.raw.route.contextId,
                    input.accepted.envelope.requestId
                ),
                typeId: RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID,
                resource,
                options: { traceId: input.accepted.raw.id.traceId }
            })
    });
    if (validateALMessageResourceLimits(message).length > 0) {
        const documentKey = toRallarCrdtDocumentKey(response.document).slice(0, LOGGED_DOCUMENT_KEY_CHARACTERS);
        console.warn(
            `CRDT catch-up answer over the message limits: update ${
                response.page.firstSequence ?? 'none'
            } of ${documentKey}`
        );
    }

    await input.context.proxy.toPeer({
        peerId: input.context.senderId,
        scope,
        message,
        fanout: 'live-only'
    });
}

interface AuthorizeAcceptedEnvelopeInput {
    readonly kind: RallarCrdtServerEnvelopeKind;
    readonly message: RallarServerWsMessage<RallarServerWsPayload>;
    readonly context: RallarServerWsMessageContext;
    readonly options: RallarCrdtServerTopicBridgeOptions;
}

async function authorizeAcceptedEnvelope(input: AuthorizeAcceptedEnvelopeInput): Promise<boolean> {
    const accepted = toAcceptedEnvelope(input.kind, input.message, input.context);
    const document = accepted.envelope.document;

    const policyDecision = evaluateRallarCrdtFeaturePolicy({
        document,
        operation: input.kind === 'update'
            ? 'ws-send'
            : input.kind === 'catch-up-request'
            ? 'durable-catch-up'
            : 'peer-catch-up',
        policies: input.options.policies
    });
    if (!policyDecision.allowed) {
        return false;
    }

    const documentAuthorized = await Promise.resolve(
        input.options.authorizeDocument?.({
            kind: input.kind,
            document,
            envelope: accepted.envelope,
            trusted: accepted.trusted,
            raw: accepted.raw
        }) ?? true
    );
    if (!documentAuthorized || document.scope !== 'principal' || !isPeerEnvelopeKind(input.kind)) {
        return documentAuthorized;
    }
    return await input.options.readSenderPrincipalId?.(accepted.trusted) === document.principalId;
}

function isPeerEnvelopeKind(kind: RallarCrdtServerEnvelopeKind): boolean {
    return PEER_ENVELOPE_KINDS.some((peerKind) => peerKind === kind);
}

function toAcceptedEnvelope<K extends RallarCrdtServerEnvelopeKind>(
    kind: K,
    message: RallarServerWsMessage<RallarServerWsPayload>,
    context: RallarServerWsMessageContext
): RallarCrdtAcceptedEnvelopeByKind<K> {
    // The topic router invokes this listener only after validating the payload for this type ID.
    return {
        kind,
        envelope: message.payload as RallarCrdtEnvelopeByKind[K],
        trusted: toTrustedMetadata(message, context),
        raw: message.raw
    } as RallarCrdtAcceptedEnvelopeByKind<K>;
}

function toTypeId(kind: RallarCrdtServerEnvelopeKind): string {
    switch (kind) {
        case 'update':
            return RALLAR_CRDT_UPDATE_TYPE_ID;
        case 'sync-request':
            return RALLAR_CRDT_SYNC_REQUEST_TYPE_ID;
        case 'sync-response':
            return RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID;
        case 'catch-up-request':
            return RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID;
        case 'catch-up-response':
            return RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID;
    }
}

function toEnvelopeKind(typeId: string): RallarCrdtServerEnvelopeKind | undefined {
    switch (typeId) {
        case RALLAR_CRDT_UPDATE_TYPE_ID:
            return 'update';
        case RALLAR_CRDT_SYNC_REQUEST_TYPE_ID:
            return 'sync-request';
        case RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID:
            return 'sync-response';
        case RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID:
            return 'catch-up-request';
        case RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID:
            return 'catch-up-response';
        default:
            return undefined;
    }
}

function toTopicId(scope: RallarCrdtServerTopicScope): string {
    return scope === 'room' ? RALLAR_CRDT_ROOM_TOPIC_ID : RALLAR_CRDT_APP_TOPIC_ID;
}

function toTrustedMetadata(
    message: RallarServerWsMessage<RallarServerWsPayload>,
    context: RallarServerWsMessageContext
): RallarCrdtServerTrustedMetadata {
    const envelope = message.payload && typeof message.payload === 'object' ? message.payload : undefined;
    const actorId = envelope ? Reflect.get(envelope, 'actorId') : undefined;
    const sessionId = envelope ? Reflect.get(envelope, 'sessionId') : undefined;

    return {
        senderId: context.senderId,
        sessionId: context.senderId,
        claimedActorId: typeof actorId === 'string' ? actorId : undefined,
        claimedSessionId: typeof sessionId === 'string' ? sessionId : message.raw.id.sessionId,
        receivedAtEpochMs: message.receivedAtEpochMs,
        topicId: message.raw.route.topicId,
        typeId: message.raw.payload.typeId,
        roomId: context.roomId,
        roomRef: context.roomRef
    };
}
