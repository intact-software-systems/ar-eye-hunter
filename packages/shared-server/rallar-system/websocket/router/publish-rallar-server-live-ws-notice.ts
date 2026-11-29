import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALMessageExpireAtMs, type ALQosEffectivePolicy } from '@shared/al-contracts/al-policy.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { WsServerLiveSendResult } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import {
    encodeLiveWsNotice,
    type LiveWsAudience,
    type LiveWsInboundReference,
    type LiveWsNotice,
    type LiveWsPublicationInput
} from '../../queue-pubsub/live-ws-notice.ts';
import {
    isRoomSnapshotPublication,
    partitionRoomSnapshotPublication
} from '../../queue-pubsub/partition-room-snapshot-publication.ts';
import type {
    PublishRallarServerWsMessageInput,
    RallarServerWsPublication
} from './publish-rallar-server-ws-message.ts';
import { toRallarServerWsLivePublishResult } from './rallar-server-ws-publish-result.ts';
import type { RallarServerWsPublishResult } from './rallar-server-ws-router-contracts.ts';
import { readLiveWsPublicationAudience, resolveLiveWsPublicationScope } from './read-live-ws-publication-audience.ts';

interface ToLiveWsPublicationInput {
    readonly message: ALMessage;
    readonly audience: LiveWsAudience;
    readonly channel: string;
    readonly publisherId: string;
    readonly expiresAtMs: number;
    readonly inbound: LiveWsInboundReference | undefined;
    readonly inboundScope: StateScope | null | undefined;
}

export async function publishRallarServerLiveWsNotice(
    input: PublishRallarServerWsMessageInput,
    effective: ALQosEffectivePolicy
): Promise<RallarServerWsPublication> {
    const publication = input.livePublication;
    if (!publication) {
        return failedLivePublication(input, 'The live WS publication has no authorized audience.');
    }
    try {
        const audience = await readLiveWsPublicationAudience(input);
        if (!audience) {
            return failedLivePublication(input, 'The live WS publication has no authorized audience.');
        }
        const expiresAtMs = resolveALMessageExpireAtMs(input.message, effective) ?? Number.MAX_SAFE_INTEGER;
        if (expiresAtMs <= input.nowEpochMs) {
            return {
                result: { fanout: input.fanout, status: 'expired', message: input.message, entries: [] },
                noticeTransportFailed: false
            };
        }
        const notice = toLiveWsPublicationInput({
            message: input.message,
            audience,
            channel: publication.channel,
            publisherId: publication.publisherId,
            expiresAtMs,
            inbound: input.inbound,
            inboundScope: input.inboundScope
        });
        return notice.left === undefined
            ? await publishLocalFirstOrLiveWsNotice(input, publication, notice.right!)
            : failedLivePublication(input, notice.left);
    }
    catch (error) {
        return failedLivePublication(input, toError(error).message);
    }
}

/**
 * A server or handler unicast has no stored row, so it is written here when its addressee is connected and authorized
 * here, and then no process is told; only an addressee elsewhere costs the notice. Every other publication, a client's
 * unicast with its inbound reference among them, publishes its notice and then writes to the recipients here.
 */
async function publishLocalFirstOrLiveWsNotice(
    input: PublishRallarServerWsMessageInput,
    publication: NonNullable<PublishRallarServerWsMessageInput['livePublication']>,
    notice: LiveWsPublicationInput
): Promise<RallarServerWsPublication> {
    if (notice.audience.mode !== 'peer' || input.inbound !== undefined) {
        const published = await publishLiveWsNotice(input, publication, notice);
        return published.result.status === 'cluster-published'
            ? withLocalWriteAfterPublication(input, notice, published)
            : published;
    }
    const local = sendLocalLiveWsNotice(input, notice);
    return local.status === 'no-recipients'
        ? await publishLiveWsNotice(input, publication, notice)
        : { result: toLocalFirstPublishResult(input, local), noticeTransportFailed: false };
}

/** Publishes the notice to every process; it writes nothing to a socket here. */
async function publishLiveWsNotice(
    input: PublishRallarServerWsMessageInput,
    publication: NonNullable<PublishRallarServerWsMessageInput['livePublication']>,
    notice: LiveWsPublicationInput
): Promise<RallarServerWsPublication> {
    const encoded = toEncodedLiveWsNotices(notice);
    if (encoded.left !== undefined) {
        return failedLivePublication(input, encoded.left);
    }
    try {
        for (const part of encoded.right!) {
            await publication.transport.publish(part);
        }
    }
    catch (error) {
        return { ...failedLivePublication(input, toError(error).message), noticeTransportFailed: true };
    }
    return {
        result: { fanout: input.fanout, status: 'cluster-published', message: input.message, entries: [] },
        noticeTransportFailed: false
    };
}

/** Sends a published notice to the recipients here; a local failure is a diagnostic on the published result. */
function withLocalWriteAfterPublication(
    input: PublishRallarServerWsMessageInput,
    notice: LiveWsPublicationInput,
    published: RallarServerWsPublication
): RallarServerWsPublication {
    const localFailureReason = sendLocalPublishedLiveWsNotice(input, notice);
    return localFailureReason === undefined
        ? published
        : { ...published, result: { ...published.result, reason: localFailureReason } };
}

/** Every part encodes before any is published, so an oversized part never leaves a partial publication. */
function toEncodedLiveWsNotices(notice: LiveWsPublicationInput): Either<string, readonly LiveWsNotice[]> {
    const parts: Either<string, readonly LiveWsPublicationInput[]> = isRoomSnapshotPublication(notice)
        ? partitionRoomSnapshotPublication(notice)
        : Either.ofRight([notice]);
    if (parts.left !== undefined) {
        return Either.ofLeft(parts.left);
    }
    const encoded: LiveWsNotice[] = [];
    for (const part of parts.right!) {
        const result = encodeLiveWsNotice(part);
        if (result.kind === 'oversize') {
            return Either.ofLeft(`Live WS notice is oversized (${result.inlineBytes} bytes).`);
        }
        encoded.push(result.notice);
    }
    return Either.ofRight(encoded);
}

function toLiveWsPublicationInput(input: ToLiveWsPublicationInput): Either<string, LiveWsPublicationInput> {
    const common = {
        channel: input.channel,
        publisherId: input.publisherId,
        expiresAtMs: input.expiresAtMs,
        message: input.message,
        ...(input.inbound === undefined ? {} : { inbound: input.inbound })
    };
    if (input.audience.mode === 'broad' && input.audience.targetMode === 'all') {
        return Either.ofRight({ ...common, audience: input.audience });
    }
    const scope = resolveLiveWsPublicationScope(input.message, input.audience, input.inboundScope);
    if (scope.left !== undefined) {
        return Either.ofLeft(scope.left);
    }
    return Either.ofRight({ ...common, audience: input.audience, scope: scope.right! });
}

/** Sends to the notice's recipients connected and authorized here, with the authority a receiving process uses. */
function sendLocalLiveWsNotice(
    input: PublishRallarServerWsMessageInput,
    notice: LiveWsPublicationInput
): WsServerLiveSendResult {
    return input.service.sendToTargetsWithResult({
        message: input.message,
        sentPositions: null,
        expiresAtMs: notice.expiresAtMs,
        recipientSessionIds: notice.audience.mode === 'broad' ? undefined : notice.audience.recipientSessionIds,
        inboundScope: notice.scope,
        recipientScope: notice.scope,
        recipientPrincipalId: notice.audience.mode === 'principal'
            ? notice.audience.principalRef.principalId
            : undefined,
        roomSessionGenerations: notice.audience.mode === 'generation-room'
            ? notice.audience.generations
            : undefined,
        requireAuthenticatedRecipient: true
    });
}

function sendLocalPublishedLiveWsNotice(
    input: PublishRallarServerWsMessageInput,
    notice: LiveWsPublicationInput
): string | undefined {
    try {
        const result = sendLocalLiveWsNotice(input, notice);
        return result.failedCount > 0
            ? `Local WS send failed after publication: ${toLocalFailureText(result)}`
            : undefined;
    }
    catch (error) {
        return `Local WS send failed after publication: ${toError(error).message}`;
    }
}

/** A unicast written here, or found here and failed: either way no process was told. */
function toLocalFirstPublishResult(
    input: PublishRallarServerWsMessageInput,
    local: WsServerLiveSendResult
): RallarServerWsPublishResult {
    const result = toRallarServerWsLivePublishResult(input.message, input.fanout, local);
    return local.failedCount > 0 ? { ...result, reason: `Local WS send failed: ${toLocalFailureText(local)}` } : result;
}

function toLocalFailureText(result: WsServerLiveSendResult): string {
    return `${result.failedCount}/${result.recipientCount} local recipients; ` +
        `first error: ${result.failures[0]?.reason ?? 'unknown failure'}`;
}

/**
 * A failed publication, printed once for an admitted, proxied or server message, and marked as one that never reached
 * the transport; `publishLiveWsNotice` marks the transport's own throw over it.
 */
function failedLivePublication(input: PublishRallarServerWsMessageInput, reason: string): RallarServerWsPublication {
    if (input.origin) {
        console.error(
            `Rallar server WS ${input.origin} publication failed for ` +
                `${input.message.route.topicId} (${input.message.id.msgId}): ${reason}`
        );
    }
    return {
        result: { fanout: input.fanout, status: 'failed', message: input.message, entries: [], reason },
        noticeTransportFailed: false
    };
}
