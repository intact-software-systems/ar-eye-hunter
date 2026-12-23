import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALQosEffectivePolicy } from '@shared/al-contracts/al-policy.ts';
import { resolveALMessageExpireAtMs } from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type {
    WsDeliveryDiagnosticsEvent,
    WsDeliveryDiagnosticsSink,
    WsServerLiveSendResult
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';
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
import { decideRouteRule, getRouteRule } from '../session-route/route-rule-experiment.ts';
import type {
    PublishRallarServerWsMessageInput,
    RallarServerWsPublication
} from './publish-rallar-server-ws-message.ts';
import { toRallarServerWsLivePublishResult } from './rallar-server-ws-publish-result.ts';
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

/** A notice ready to publish: every part encoded before anything is written or published. */
interface EncodedLiveWsPublication {
    readonly input: PublishRallarServerWsMessageInput;
    readonly publication: NonNullable<PublishRallarServerWsMessageInput['livePublication']>;
    readonly notice: LiveWsPublicationInput;
    readonly parts: readonly LiveWsNotice[];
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
        if (isRoomAudienceWithNoRecipient(audience, input.message.id.senderId)) {
            recordDeliveryDiagnostics(publication.deliveryDiagnostics, { kind: 'room-publication-no-recipient' });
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
        if (notice.left !== undefined) {
            return failedLivePublication(input, notice.left);
        }
        const parts = toEncodedLiveWsNotices(notice.right!);
        if (parts.left !== undefined) {
            return failedLivePublication(input, parts.left);
        }
        const published = await publishLocalFirstOrLiveWsNotice({
            input,
            publication,
            notice: notice.right!,
            parts: parts.right!
        });
        // A live publication is the WS leg's one send, so the ingress instance, which holds the origin's socket, reports it.
        input.service.sendOrderingReport(
            input.message,
            'recipientSessionIds' in audience ? audience.recipientSessionIds : undefined,
            []
        );
        return published;
    }
    catch (error) {
        return failedLivePublication(input, toError(error).message);
    }
}

/**
 * A unicast the server application, a handler or a proxy rule publishes has no stored row, so where the publication
 * can read connection currentness it is written here first, and no process is told when it reached its session's
 * current connection here. Every other publication, a client's unicast with its inbound reference among them,
 * publishes its notice and then writes to the recipients here.
 */
async function publishLocalFirstOrLiveWsNotice(encoded: EncodedLiveWsPublication): Promise<RallarServerWsPublication> {
    const { input, publication, notice } = encoded;
    const readConnectionCurrentness = publication.readConnectionCurrentness;
    if (notice.audience.mode === 'peer' && input.inbound === undefined && readConnectionCurrentness !== undefined) {
        return getRouteRule() === 'today'
            ? await publishLocalFirstLiveWsNotice(encoded, readConnectionCurrentness)
            : await publishLiveWsNoticeByRouteRule(encoded, notice.audience.recipientSessionIds);
    }
    const published = await publishLiveWsNotice(encoded);
    return published.result.status === 'cluster-published'
        ? writeLocalCopyAfterPublication(encoded, published)
        : published;
}

/** A room audience that names only its sender's own session reaches nobody else, as one that names none does. */
function isRoomAudienceWithNoRecipient(audience: LiveWsAudience, senderId: string): boolean {
    return (audience.mode === 'room' || audience.mode === 'generation-room') &&
        audience.recipientSessionIds.every((sessionId) => sessionId === senderId);
}

function recordDeliveryDiagnostics(
    deliveryDiagnostics: WsDeliveryDiagnosticsSink | undefined,
    event: WsDeliveryDiagnosticsEvent
): void {
    try {
        deliveryDiagnostics?.(event);
    }
    catch {
        // A sink that throws must never change the publication.
    }
}

/** Writes a published notice to the recipients here; a local failure is a diagnostic on the published result. */
function writeLocalCopyAfterPublication(
    encoded: EncodedLiveWsPublication,
    published: RallarServerWsPublication
): RallarServerWsPublication {
    const localFailure = toLocalWriteFailureText(writeLocalLiveWsNotice(encoded.input, encoded.notice));
    return localFailure === undefined
        ? published
        : toLocalFailurePublication(published, `Local WS send failed after publication: ${localFailure}`);
}

/**
 * Writes the unicast here, then publishes its notice unless the write reached its session's current connection: the
 * socket written may be a stale one whose session has reconnected to another process. A write that finds the message
 * past its deadline publishes nothing.
 */
async function publishLocalFirstLiveWsNotice(
    encoded: EncodedLiveWsPublication,
    readConnectionCurrentness: (connection: ConnectionContext) => Promise<boolean>
): Promise<RallarServerWsPublication> {
    const { input, notice } = encoded;
    const local = writeLocalLiveWsNotice(input, notice);
    const written = local.right;
    if (
        written?.status === 'expired' ||
        (written?.status === 'sent-live' &&
            await readWrittenConnectionsCurrentness(input, written, readConnectionCurrentness))
    ) {
        return {
            result: toRallarServerWsLivePublishResult(input.message, input.fanout, written),
            noticeTransportFailed: false
        };
    }
    const published = await publishLiveWsNotice(encoded);
    const localFailure = toLocalWriteFailureText(local);
    return localFailure === undefined
        ? published
        : toLocalFailurePublication(published, `Local WS send failed before publication: ${localFailure}`);
}

/**
 * EXPERIMENT (route rule, never merge). The view decides before anything is written, in place of the currentness read:
 * a session whose connection is here is written here; one whose route is uncertain is neither written nor published
 * for; one with no such socket here is left to the notice, which is published when any session is. A peer audience
 * names one session, so in practice exactly one of the three happens.
 */
async function publishLiveWsNoticeByRouteRule(
    encoded: EncodedLiveWsPublication,
    recipientSessionIds: readonly string[]
): Promise<RallarServerWsPublication> {
    const { input, notice } = encoded;
    const decisions = recipientSessionIds.map((sessionId) => ({
        sessionId,
        decision: decideRouteRule(sessionId, input.service.socket.connections.get(sessionId), 'server-unicast')
    }));
    const writtenHere = decisions.filter(({ decision }) => decision === 'write').map(({ sessionId }) => sessionId);
    const local = writtenHere.length > 0 ? writeLocalLiveWsNotice(input, notice, writtenHere) : undefined;
    if (decisions.some(({ decision }) => decision === 'not-here')) {
        const published = await publishLiveWsNotice(encoded);
        const localFailure = local === undefined ? undefined : toLocalWriteFailureText(local);
        return localFailure === undefined
            ? published
            : toLocalFailurePublication(published, `Local WS send failed before publication: ${localFailure}`);
    }
    if (local === undefined) {
        return {
            result: { fanout: input.fanout, status: 'no-recipients', message: input.message, entries: [] },
            noticeTransportFailed: false
        };
    }
    return local.right === undefined
        ? failedLivePublication(input, local.left ?? 'Local WS send failed.')
        : {
            result: toRallarServerWsLivePublishResult(input.message, input.fanout, local.right),
            noticeTransportFailed: false
        };
}

/**
 * A currentness read that throws counts as not current, so the notice is published rather than lost. The connection is
 * looked up by session id after the write: a peer audience names one session, and its socket here is the one written.
 */
async function readWrittenConnectionsCurrentness(
    input: PublishRallarServerWsMessageInput,
    written: WsServerLiveSendResult,
    readConnectionCurrentness: (connection: ConnectionContext) => Promise<boolean>
): Promise<boolean> {
    try {
        for (const recipient of written.recipients) {
            const connection = input.service.socket.connections.get(recipient.connectionId);
            if (connection === undefined || !await readConnectionCurrentness(connection)) {
                return false;
            }
        }
        return written.recipients.length > 0;
    }
    catch (error) {
        console.error(
            `Rallar server WS connection currentness read failed for ${input.message.route.topicId} ` +
                `(${input.message.id.msgId}); its notice is published: ${toError(error).message}`
        );
        return false;
    }
}

/** Publishes every encoded part to every process; it writes nothing to a socket here. */
async function publishLiveWsNotice(encoded: EncodedLiveWsPublication): Promise<RallarServerWsPublication> {
    const { input, publication, parts } = encoded;
    try {
        for (const part of parts) {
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

/** A local failure is a diagnostic on the publication's result, after any reason the publication gave itself. */
function toLocalFailurePublication(
    published: RallarServerWsPublication,
    localReason: string
): RallarServerWsPublication {
    const reason = published.result.reason === undefined ? localReason : `${published.result.reason}; ${localReason}`;
    return { ...published, result: { ...published.result, reason } };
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

/** Writes to the notice's recipients connected and authorized here, with the authority a receiving process uses. */
function writeLocalLiveWsNotice(
    input: PublishRallarServerWsMessageInput,
    notice: LiveWsPublicationInput,
    // EXPERIMENT (route rule, never merge): the sessions of the audience the view lets this process write.
    routeRuleRecipientSessionIds?: readonly string[]
): Either<string, WsServerLiveSendResult> {
    try {
        return Either.ofRight(input.service.sendToTargetsWithResult({
            message: input.message,
            sentPositions: null,
            expiresAtMs: notice.expiresAtMs,
            recipientSessionIds: notice.audience.mode === 'broad'
                ? undefined
                : routeRuleRecipientSessionIds ?? notice.audience.recipientSessionIds,
            inboundScope: notice.scope,
            recipientScope: notice.scope,
            recipientPrincipalId: notice.audience.mode === 'principal'
                ? notice.audience.principalRef.principalId
                : undefined,
            roomSessionGenerations: notice.audience.mode === 'generation-room'
                ? notice.audience.generations
                : undefined,
            requireAuthenticatedRecipient: true
        }));
    }
    catch (error) {
        return Either.ofLeft(toError(error).message);
    }
}

function toLocalWriteFailureText(local: Either<string, WsServerLiveSendResult>): string | undefined {
    if (local.left !== undefined) {
        return local.left;
    }
    return local.right!.failedCount > 0 ? toLocalFailureText(local.right!) : undefined;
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
