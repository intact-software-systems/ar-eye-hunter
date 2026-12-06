import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALEventRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import {
    evaluateRallarCrdtFeaturePolicy,
    toRallarCrdtAppendCursor,
    RALLAR_CRDT_APP_TOPIC_ID,
    RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
    RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID,
    RALLAR_CRDT_PROTOCOL_VERSION,
    RALLAR_CRDT_ROOM_TOPIC_ID,
    RALLAR_CRDT_SYNC_REQUEST_TYPE_ID,
    RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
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
    RallarServerWsTopicDefinition
} from '../../websocket/router/rallar-server-ws-router-contracts.ts';
import {
    RALLAR_CRDT_SERVER_DEFAULT_MAX_SYNC_BYTES,
    RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES,
    type RallarCrdtServerAcceptedEnvelope,
    type RallarCrdtServerEnvelopeKind,
    type RallarCrdtServerTopicBridge,
    type RallarCrdtServerTopicBridgeOptions,
    type RallarCrdtServerTopicScope,
    type RallarCrdtServerTrustedMetadata,
    type RallarCrdtServerWsTopicInstaller
} from './rallar-crdt-server-contracts.ts';
import { validateRallarCrdtServerLiveEnvelope } from './validate-rallar-crdt-server-live-envelope.ts';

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
    const defaultUpdateBytes = input.options.maxUpdateBytes ?? RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES;
    const updateLimits = (input.options.policies ?? []).filter(policy =>
        policy.rollout !== 'disabled' && (policy.scope === input.topicScope || policy.scope === 'any' || policy.scope === undefined)
    ).map(policy => policy.quota?.maxUpdateBytes ?? defaultUpdateBytes);
    const maxPayloadBytes = input.kind === 'update'
        ? Math.max(defaultUpdateBytes, ...updateLimits)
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

    const page = await repository.listAfter({
        document: input.accepted.envelope.document,
        afterSequence: input.accepted.envelope.afterSequence,
        afterCursor: input.accepted.envelope.afterCursor,
        limit: input.accepted.envelope.maxUpdateCount
    });
    const snapshot = input.accepted.envelope.includeSnapshot === false
        ? undefined
        : await repository.readSnapshot(input.accepted.envelope.document);
    let response: RallarCrdtCatchUpResponseEnvelope = {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        requestId: input.accepted.envelope.requestId,
        document: input.accepted.envelope.document,
        createdAtEpochMs: Date.now(),
        snapshot,
        page
    };

    const limit = input.options.maxSyncBytes ?? RALLAR_CRDT_SERVER_DEFAULT_MAX_SYNC_BYTES;
    const encoder = new TextEncoder();
    if (encoder.encode(JSON.stringify(response)).length > limit) {
        // Resume from the last delivered append without dropping the requested snapshot.
        let low = 0;
        let high = page.records.length;
        while (low < high) {
            const count = Math.ceil((low + high) / 2);
            const records = page.records.slice(0, count);
            const lastSequence = records[count - 1].append.appendSequence;
            const candidate = { ...response, page: { ...page, records, lastSequence,
                nextCursor: toRallarCrdtAppendCursor(lastSequence), hasMore: count < page.records.length || page.hasMore } };
            if (encoder.encode(JSON.stringify(candidate)).length <= limit) {
                low = count;
                response = candidate;
            } else {
                high = count - 1;
            }
        }
        if (low === 0) return;
    }

    await input.context.proxy.toPeer({
        peerId: input.context.senderId,
        scope,
        message: newALUntargetedMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: input.context.service.name,
                route: newALEventRoute(
                    input.accepted.raw.route.topicId,
                    input.accepted.raw.route.contextId,
                    input.accepted.envelope.requestId
                ),
                typeId: RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID,
                resource: response,
                options: { traceId: input.accepted.raw.id.traceId }
            }
        ),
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

    return await Promise.resolve(
        input.options.authorizeDocument?.({
            kind: input.kind,
            document,
            envelope: accepted.envelope,
            trusted: accepted.trusted,
            raw: accepted.raw
        }) ?? true
    );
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
