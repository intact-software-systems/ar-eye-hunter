import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { hasALDeliveryDurableWork } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ClientPrincipalRef } from '@shared/api/client-types.ts';
import { resolveWsQueueBoxServerProvenScope } from '@shared/services/ws-queue-box-server/scope/resolve-ws-queue-box-server-recipient-scope.ts';
import type { WsServerLiveSendResult } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { PublishRallarServerWsMessageInput } from './publish-rallar-server-ws-message.ts';
import { resolveAuthorizedRoomSessionIds } from './rallar-server-ws-publication-audience.ts';
import {
    toRallarServerWsLivePublishResult,
    toRallarServerWsOutboxPublishResult
} from './rallar-server-ws-publish-result.ts';
import type { RallarServerWsPublishResult } from './rallar-server-ws-router-contracts.ts';

export async function publishRallarServerWsFanout(
    input: PublishRallarServerWsMessageInput
): Promise<RallarServerWsPublishResult> {
    switch (input.fanout) {
        case 'none':
            return { fanout: 'none', status: 'none', message: input.message, sentCount: 0, entries: [] };
        case 'outbox': {
            if (readPrincipalAudienceRef(input.message) !== undefined) {
                return {
                    fanout: input.fanout,
                    status: 'failed',
                    message: input.message,
                    entries: [],
                    reason: 'A principal broadcast publishes only on its live carrier.'
                };
            }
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
            if (result.verdict.kind === 'failed') {
                console.warn(
                    `The WS outbox did not take message ${input.message.id.msgId} on topic ` +
                        `${input.message.route.topicId}: ${result.verdict.detail}`
                );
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
