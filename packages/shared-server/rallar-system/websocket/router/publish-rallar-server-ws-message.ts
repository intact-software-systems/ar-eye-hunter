import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALSequenceMintTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { hasALDeliveryDurableWork } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ClientPrincipalRef } from '@shared/api/client-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { RallarServerWsFanout } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { Either } from '@shared/resilience/Either.ts';
import { resolveWsQueueBoxServerProvenScope } from '@shared/services/ws-queue-box-server/scope/resolve-ws-queue-box-server-recipient-scope.ts';
import type { WsServerLiveSendResult } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import type { LiveWsInboundReference } from '../../queue-pubsub/live-ws-notice.ts';
import { publishRallarServerLiveWsNotice } from './publish-rallar-server-live-ws-notice.ts';
import {
    isAuthorizedRoomAudience,
    readRallarServerWsPublicationAudience,
    resolveAuthorizedRoomSessionIds,
    type RallarServerWsPublicationAudience,
    type RallarServerWsPublicationRefusal,
    type ReadRallarServerWsPublicationAudienceInput
} from './rallar-server-ws-publication-audience.ts';
import {
    toRallarServerWsLivePublishResult,
    toRallarServerWsOutboxPublishResult
} from './rallar-server-ws-publish-result.ts';
import type {
    RallarServerWsPublishInputDto,
    RallarServerWsPublishResult,
    RallarServerWsRoomAudience,
    RallarServerWsRouterOptions,
    RallarServerWsTopicAccess
} from './rallar-server-ws-router-contracts.ts';
import { validateRallarServerWsPublishScope } from './validate-rallar-server-ws-publish-scope.ts';

export interface PublishRallarServerWsMessageInput {
    readonly service: WsQueueBoxServerService;
    readonly message: ALMessage;
    readonly fanout: RallarServerWsFanout;
    readonly wakeOutbox?: () => void;
    readonly audience?: RallarServerWsRoomAudience;
    readonly admittedPeerIds?: readonly string[];
    /** An explicit public scope or authenticated inbound scope; absent proof refuses unicast. */
    readonly inboundScope?: StateScope | null;
    readonly nowEpochMs: number;
    readonly livePublication?: RallarServerWsRouterOptions['livePublication'];
    readonly readServerPublishAudience?: RallarServerWsRouterOptions['readServerPublishAudience'];
    readonly inbound?: LiveWsInboundReference;
    readonly origin?: 'server' | 'proxy' | 'admitted';
    readonly definition: ReadRallarServerWsPublicationAudienceInput['definition'];
    readonly topic: RallarServerWsTopicAccess;
    readonly senderId: string;
    readonly producerId: string | undefined;
    readonly authorizeRoomMessage?: RallarServerWsRouterOptions['authorizeRoomMessage'];
}

/**
 * One publication as the router learns it: the result its caller is told, and whether the live notice's transport threw,
 * so no process was told and nobody was written a copy. That failure is the one the live resend publishes again (M7);
 * every other failure is the same at every attempt. The fact stays off the public result: what the server application
 * publishes itself is not published again (D16 c).
 */
export interface RallarServerWsPublication {
    readonly result: RallarServerWsPublishResult;
    readonly noticeTransportFailed: boolean;
}

/** A malformed call is a programmer error, before operational audience reads can fail. */
export function assertRallarServerWsPublishInput(input: RallarServerWsPublishInputDto): void {
    const message = input?.message;
    if (
        !input || typeof input !== 'object' || Array.isArray(input) ||
        !message || typeof message !== 'object' || Array.isArray(message) ||
        !message.id || typeof message.id !== 'object' ||
        !message.route || typeof message.route !== 'object' ||
        !message.payload || typeof message.payload !== 'object'
    ) {
        throw new TypeError('Public WS publication requires a message DTO.');
    }
}

export async function publishRallarServerWsMessage(
    input: PublishRallarServerWsMessageInput
): Promise<RallarServerWsPublication> {
    if (input.topic.participation === 'server' && input.fanout === 'outbox') {
        return toFailedPublishResult(input, 'A server topic publishes only on its live carrier.');
    }
    if (input.fanout === 'outbox' && readPrincipalAudienceRef(input.message) !== undefined) {
        return toFailedPublishResult(input, 'A principal broadcast publishes only on its live carrier.');
    }
    if (input.audience !== undefined) {
        return await publishAuthorizedRallarServerWsMessage(input);
    }
    let audience: Either<RallarServerWsPublicationRefusal, RallarServerWsPublicationAudience>;
    try {
        audience = await readRallarServerWsPublicationAudience({
            message: input.message,
            fanout: input.fanout,
            origin: input.origin,
            definition: input.definition,
            topic: input.topic,
            senderId: input.senderId,
            producerId: input.producerId,
            authorizeRoomMessage: input.authorizeRoomMessage,
            readServerPublishAudience: input.readServerPublishAudience
        });
    }
    catch (error) {
        // A public publish reports a failed operation; admitted/proxy dispatch keeps its retry signal.
        if (input.origin === 'proxy' || input.origin === 'admitted') {
            throw error;
        }
        return toFailedPublishResult(input, error instanceof Error ? error.message : String(error));
    }
    if (audience.left !== undefined) {
        return audience.left.refusal === undefined
            ? toFailedPublishResult(input, audience.left.reason)
            : toPublication({
                fanout: input.fanout,
                status: 'refused',
                message: input.message,
                entries: [],
                reason: audience.left.reason,
                refusal: audience.left.refusal
            });
    }
    return await publishAuthorizedRallarServerWsMessage({ ...input, audience: audience.right!.frozen });
}

/** The topic's fanout alone picks the carrier; the message's QoS never moves it to another one. */
async function publishAuthorizedRallarServerWsMessage(
    input: PublishRallarServerWsMessageInput
): Promise<RallarServerWsPublication> {
    const scopeIssues = validateRallarServerWsPublishScope(input);
    if (scopeIssues.length > 0) {
        return toFailedPublishResult(input, scopeIssues.join('; '));
    }
    if (isUnmintedServerSequence(input)) {
        return toFailedPublishResult(
            input,
            'A server publication that names an ordering key without a sequence needs the outbox fanout, which mints it.'
        );
    }
    if (input.fanout === 'none') {
        return toPublication(await publishRallarServerWsFanout(input));
    }
    const targets = input.message.targets;
    const roomTarget = targets?.mode === 'multicast' ||
        (targets?.mode === 'broadcast' && targets.scope === 'room');
    if (input.livePublication && roomTarget && !readALTargetGroupRef(input.message)) {
        return toFailedPublishResult(input, 'Room publication requires a full group reference.');
    }
    if (input.livePublication && roomTarget && !input.audience) {
        return toFailedPublishResult(input, 'Room publication has no authorized frozen audience.');
    }
    if (input.audience && !isAuthorizedRoomAudience(input.message, input.audience, input.nowEpochMs)) {
        return toFailedPublishResult(input, 'Room publication audience does not authorize the final message targets.');
    }
    if (input.fanout === 'live-only' && input.livePublication) {
        return await publishRallarServerLiveWsNotice(
            input,
            input.service.resolveOutboundPolicy(input.message).effective
        );
    }
    return toPublication(await publishRallarServerWsFanout(input));
}

async function publishRallarServerWsFanout(
    input: PublishRallarServerWsMessageInput
): Promise<RallarServerWsPublishResult> {
    switch (input.fanout) {
        case 'none':
            return { fanout: 'none', status: 'none', message: input.message, sentCount: 0, entries: [] };
        case 'outbox': {
            const admitted = toAdmittedAudience(input);
            const result = await input.service.enqueueOutboxIfAbsent(input.message, {
                admittedAudience: admitted?.sessionIds,
                admittedConnectionGenerationIds: admitted?.connectionGenerationIds,
                recipientScope: readALTargetGroupRef(input.message) === undefined
                    ? resolveWsQueueBoxServerProvenScope(input.message, input.inboundScope) ?? undefined
                    : undefined
            });
            if (hasALDeliveryDurableWork(result.verdict)) {
                input.wakeOutbox?.();
            }
            return toRallarServerWsOutboxPublishResult(input.fanout, result);
        }
        case 'live-only': {
            const groupRef = readALTargetGroupRef(input.message);
            const principalRef = readPrincipalAudienceRef(input.message);
            const recipientSessionIds = input.audience === undefined ? undefined : resolveAuthorizedRoomSessionIds({
                message: input.message,
                audience: input.audience,
                admittedPeerIds: input.admittedPeerIds,
                topic: input.topic,
                nowEpochMs: input.nowEpochMs
            });
            const result = input.service.sendToTargetsWithResult({
                message: input.message,
                sentPositions: null,
                recipientSessionIds,
                admittedPeerIds: input.admittedPeerIds,
                roomSessionGenerations: input.topic.participation === 'server'
                    ? input.audience?.recipientConnectionGenerationIds
                    : undefined,
                requireAuthenticatedRecipient: input.topic.participation === 'server' || undefined,
                inboundScope: input.inboundScope,
                recipientScope: principalRef ?? (input.audience && groupRef
                    ? { applicationId: groupRef.applicationId, workspaceId: groupRef.workspaceId }
                    : undefined),
                recipientPrincipalId: principalRef?.principalId
            });
            if (result.status === 'no-recipients') {
                console.warn(`Rallar server WS topic had no recipients: ${input.message.route.topicId}`);
            }
            input.service.sendOrderingReport(
                input.message,
                recipientSessionIds,
                toLiveOnlyUnsentSessionIds(recipientSessionIds, result)
            );
            return toRallarServerWsLivePublishResult(input.message, input.fanout, result);
        }
    }
}

/** The principal a broadcast names as its whole audience; a room it names as well owns the audience instead. */
function readPrincipalAudienceRef(message: ALMessage): ClientPrincipalRef | undefined {
    const targets = message.targets;
    return targets?.mode === 'broadcast' && targets.scope === 'principal' && targets.groupRef === undefined
        ? targets.principalRef
        : undefined;
}

/**
 * The audience sessions a live-only fanout sent nothing: a failed write, a position already past the sequence, or no
 * socket here. This fanout runs only without the live notice transport, so no other instance sends the copy and a
 * session with no socket here reached nobody. With no room audience it names the failures alone.
 */
function toLiveOnlyUnsentSessionIds(
    audience: readonly string[] | undefined,
    result: WsServerLiveSendResult
): readonly string[] {
    const unsent = new Set([...result.failures.map((failure) => failure.peerId), ...result.belowPositionPeerIds]);
    if (audience === undefined) {
        return [...unsent];
    }
    const sent = new Set(
        result.recipients.map((recipient) => recipient.peerId).filter((peerId) => !unsent.has(peerId))
    );
    return audience.filter((sessionId) => !sent.has(sessionId));
}

/** Only the outbox admission mints the server's own sequence; any other fanout would send the keyed message unsequenced. */
function isUnmintedServerSequence(input: PublishRallarServerWsMessageInput): boolean {
    return input.fanout !== 'outbox' && input.message.id.senderId === input.service.name &&
        toALSequenceMintTrackKey(input.message) !== undefined;
}

function toFailedPublishResult(input: PublishRallarServerWsMessageInput, reason: string): RallarServerWsPublication {
    return toPublication({ fanout: input.fanout, status: 'failed', message: input.message, entries: [], reason });
}

/** A publication that never reached the notice transport. */
function toPublication(result: RallarServerWsPublishResult): RallarServerWsPublication {
    return { result, noticeTransportFailed: false };
}

interface AdmittedOutboxAudience {
    readonly sessionIds: readonly string[];
    /** A granted topic's captured generation of each admitted session the route's audience still subscribes. */
    readonly connectionGenerationIds: Readonly<Record<string, string>> | undefined;
}

/**
 * The sessions the live branch would address, handed to the outbox beside the message: the server's own
 * outbound owner sends to that audience and its pending row expects it, never the sessions that happen to
 * be connected to the instance that dequeues it (D24, D43). The wire message stays as the origin sent it,
 * so a room larger than the collection limit still fans out. On a granted topic the admitted sessions are those the
 * route's audience still subscribes, and each one's subscription generation travels with it (D489).
 */
function toAdmittedAudience(input: PublishRallarServerWsMessageInput): AdmittedOutboxAudience | undefined {
    const { message, audience, admittedPeerIds } = input;
    if (audience === undefined) {
        return undefined;
    }
    const sessionIds = resolveAuthorizedRoomSessionIds({
        message,
        audience,
        admittedPeerIds,
        topic: input.topic,
        nowEpochMs: input.nowEpochMs
    });
    const generations = audience.recipientConnectionGenerationIds;
    return {
        sessionIds,
        connectionGenerationIds: input.topic.participation === 'granted'
            ? Object.fromEntries(sessionIds.map((sessionId) => [sessionId, generations[sessionId]]))
            : undefined
    };
}
