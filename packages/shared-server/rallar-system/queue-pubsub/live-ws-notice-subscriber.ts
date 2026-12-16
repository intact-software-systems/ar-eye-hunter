import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALMessageExpireAtMs } from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { GroupScope } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import {
    filterLiveWsRoomRecipientSessionIds,
    matchesLiveWsAudience,
    resolveLiveWsRoomGroupRef
} from './live-ws-audience.ts';
import {
    decodeReceivedLiveWsNotice,
    resolvePeerKeyRecovery,
    type LiveWsAudience,
    type LiveWsNotice,
    type LiveWsNoticeTransport
} from './live-ws-notice.ts';
import {
    recordExpiredRtcNotice,
    recordRtcReceiverOutcome,
    type RtcSignalingReceiverTiming
} from './rtc-signaling-receiver-timing.ts';

export interface InstallLiveWsNoticeSubscriberInput extends RtcSignalingReceiverTiming {
    readonly transport: LiveWsNoticeTransport;
    readonly onSubscribed?: () => void;
    readonly channel: string;
    readonly nowMs: () => number;
    readonly inboundStores: readonly Pick<ALInboundAdmissionStore, 'namespace' | 'readDeliverySurface'>[];
    readonly resolveBroadRecipientSessionIds: (message: ALMessage) => readonly string[];
    readonly filterEligibleRecipientSessionIds: (
        recipientSessionIds: readonly string[],
        notice: LiveWsNotice
    ) => readonly string[];
    readonly sendToTargetsWithResult: (delivery: LiveWsNoticeSendInputDto) => void;
}

export interface LiveWsNoticeSendInputDto {
    readonly receiver?: RtcSignalingReceiverTiming;
    readonly message: ALMessage;
    readonly recipientSessionIds: readonly string[];
    readonly notice: LiveWsNotice;
    readonly audience: LiveWsAudience;
}

interface LiveWsDelivery {
    readonly message: ALMessage;
    readonly audience: LiveWsAudience;
}

type LiveWsKeyNotice = Extract<LiveWsNotice, { delivery: 'inbound-key'; }>;
type WsClientSource = Extract<ALInboundMessageRuntime.Source, { kind: 'ws-client'; }>;

/** Why a key notice delivers nothing on this process, printed once for each such notice. */
type UnresolvedLiveWsKeyReason =
    | 'unknown store namespace'
    | 'no stored row'
    | 'stored row is not a ws-client message'
    | 'stored row names another sender'
    | 'stored row names another msgId'
    | 'stored row expires before the notice'
    | 'audience cannot be rebuilt from the stored row';

export function installLiveWsNoticeSubscriber(input: InstallLiveWsNoticeSubscriberInput): Promise<void> {
    const onExpired = input.timing ? (notice: LiveWsNotice) => recordExpiredRtcNotice(input, notice) : undefined;
    return input.transport.subscribe(
        input.channel,
        async (notice) => {
            try {
                const decoded = decodeReceivedLiveWsNotice({
                    value: notice,
                    expectedChannel: input.channel,
                    nowMs: input.nowMs(),
                    onExpired
                });
                if (decoded && decoded.publisherId !== input.publisherId) {
                    await receiveLiveWsNotice(decoded, input);
                }
            }
            catch (error) {
                console.error('Live WS notice receive failed:', error);
            }
        },
        input.onSubscribed,
        onExpired
    );
}

async function receiveLiveWsNotice(
    notice: LiveWsNotice,
    input: InstallLiveWsNoticeSubscriberInput
): Promise<void> {
    const delivery = await readLiveWsDelivery(notice, input);
    if (!delivery) {
        return;
    }
    if (notice.expiresAtMs <= input.nowMs()) {
        recordRtcReceiverOutcome({ receiver: input, notice, message: delivery.message, outcome: 'expired-on-receipt' });
        return;
    }

    const candidates = delivery.audience.mode === 'broad'
        ? input.resolveBroadRecipientSessionIds(delivery.message)
        : delivery.audience.recipientSessionIds;
    const eligible = input.filterEligibleRecipientSessionIds(candidates, notice);
    if (eligible.length === 0) {
        recordRtcReceiverOutcome({ receiver: input, notice, message: delivery.message, outcome: 'ineligible' });
        return;
    }
    try {
        input.sendToTargetsWithResult({
            receiver: input.timing
                ? { timing: input.timing, readSocket: input.readSocket, publisherId: input.publisherId }
                : undefined,
            message: delivery.message,
            recipientSessionIds: eligible,
            notice,
            audience: delivery.audience
        });
    }
    catch (error) {
        recordRtcReceiverOutcome({ receiver: input, notice, message: delivery.message, outcome: 'send-failed' });
        throw error;
    }
}

/** A key notice that resolves to nothing is otherwise silent on this process, so each one prints its reason once. */
async function readLiveWsDelivery(
    notice: LiveWsNotice,
    input: InstallLiveWsNoticeSubscriberInput
): Promise<LiveWsDelivery | undefined> {
    if (notice.delivery === 'inline') {
        return { message: notice.message, audience: notice.audience };
    }
    const read = await readCanonicalLiveWsDelivery(notice, input.inboundStores, input.nowMs());
    if (read.left !== undefined && notice.expiresAtMs > input.nowMs()) {
        const { senderId, msgId } = notice.inbound.reference;
        console.error(
            `Live WS inbound-key notice not resolved (audienceMode ${notice.audienceMode}, senderId ${senderId}, ` +
                `msgId ${msgId}): ${read.left}`
        );
    }
    return read.right;
}

async function readCanonicalLiveWsDelivery(
    notice: LiveWsKeyNotice,
    stores: InstallLiveWsNoticeSubscriberInput['inboundStores'],
    nowMs: number
): Promise<Either<UnresolvedLiveWsKeyReason, LiveWsDelivery>> {
    const store = stores.find((candidate) => candidate.namespace === notice.inbound.namespace);
    if (!store) {
        return Either.ofLeft('unknown store namespace');
    }
    const surface = await store.readDeliverySurface(notice.inbound.reference, nowMs);
    if (!surface) {
        return Either.ofLeft('no stored row');
    }
    if (surface.source.kind !== 'ws-client') {
        return Either.ofLeft('stored row is not a ws-client message');
    }
    const message = surface.msg;
    const mismatch = resolveStoredRowMismatch(message, notice, surface.source);
    if (mismatch !== undefined) {
        return Either.ofLeft(mismatch);
    }
    const audience = toRecoveredAudience(message, notice, surface.source);
    return audience && matchesLiveWsAudience(message, audience)
        ? Either.ofRight({ message, audience })
        : Either.ofLeft('audience cannot be rebuilt from the stored row');
}

function resolveStoredRowMismatch(
    message: ALMessage,
    notice: LiveWsKeyNotice,
    source: WsClientSource
): UnresolvedLiveWsKeyReason | undefined {
    if (message.id.senderId !== notice.inbound.reference.senderId || source.peerId !== message.id.senderId) {
        return 'stored row names another sender';
    }
    if (message.id.msgId !== notice.inbound.reference.msgId) {
        return 'stored row names another msgId';
    }
    const canonicalExpiresAtMs = resolveALMessageExpireAtMs(message);
    return canonicalExpiresAtMs !== undefined && canonicalExpiresAtMs < notice.expiresAtMs
        ? 'stored row expires before the notice'
        : undefined;
}

function toRecoveredAudience(
    message: ALMessage,
    notice: LiveWsKeyNotice,
    source: WsClientSource
): LiveWsAudience | undefined {
    const targets = message.targets;
    if (notice.audienceMode === 'peer') {
        return toRecoveredPeerAudience(message, notice.scope, source);
    }
    if (notice.audienceMode === 'room') {
        return toRecoveredRoomAudience(message, notice.scope, source);
    }
    if (notice.audienceMode !== 'broad' || targets?.mode !== 'broadcast' || targets.scope !== notice.targetMode) {
        return undefined;
    }
    if (notice.targetMode === 'all') {
        return { mode: 'broad', targetMode: 'all' };
    }
    return isSameGroupScope(source.authenticatedScope, notice.scope)
        ? { mode: 'broad', targetMode: 'world' }
        : undefined;
}

/**
 * A unicast keyed in its sender's scope reaches its addressee in that scope; a room unicast reaches it in its room's
 * scope when the stored send's admitted audience names it, which, as a room's does, leaves the origin's own session out.
 */
function toRecoveredPeerAudience(
    message: ALMessage,
    scope: GroupScope,
    source: WsClientSource
): LiveWsAudience | undefined {
    const targets = message.targets;
    if (targets?.mode !== 'unicast') {
        return undefined;
    }
    const recovery = resolvePeerKeyRecovery(message);
    const isRecovered = recovery === 'sender-scope'
        ? isSameGroupScope(source.authenticatedScope, scope)
        : recovery === 'room-admitted' && targets.groupRef !== undefined && isSameGroupScope(targets.groupRef, scope) &&
            targets.toPeerId !== source.peerId && source.groupRecipientPeerIds?.includes(targets.toPeerId) === true;
    return isRecovered ? { mode: 'peer', recipientSessionIds: [targets.toPeerId] } : undefined;
}

/** The audience rebuilt from the stored admitted list leaves the origin's own session out, as the publisher's does. */
function toRecoveredRoomAudience(
    message: ALMessage,
    scope: GroupScope,
    source: WsClientSource
): LiveWsAudience | undefined {
    const groupRef = resolveLiveWsRoomGroupRef(message);
    if (
        !message.targets || !groupRef || source.groupRecipientPeerIds === undefined ||
        !isSameGroupScope(groupRef, scope)
    ) {
        return undefined;
    }
    return {
        mode: 'room',
        groupRef,
        recipientSessionIds: filterLiveWsRoomRecipientSessionIds(
            message.targets,
            message.id.senderId,
            source.groupRecipientPeerIds.filter((peerId) => peerId !== source.peerId)
        )
    };
}

/** A receiving API sends the decoded authority to its actual local sockets. It never re-resolves a captured room audience. */
export function sendReceivedLiveWsNotice(
    service: Pick<WsQueueBoxServerService, 'sendToTargetsWithResult'>,
    { message, recipientSessionIds, notice, audience, receiver }: LiveWsNoticeSendInputDto
): void {
    const result = service.sendToTargetsWithResult({
        message,
        sentPositions: null,
        expiresAtMs: notice.expiresAtMs,
        recipientSessionIds,
        inboundScope: message.targets?.mode === 'unicast' ? notice.scope : undefined,
        recipientScope: notice.scope,
        recipientPrincipalId: audience.mode === 'principal'
            ? audience.principalRef.principalId
            : undefined,
        roomSessionGenerations: audience.mode === 'generation-room' ? audience.generations : undefined,
        requireAuthenticatedRecipient: true
    });
    recordRtcReceiverOutcome({ receiver, notice, message, outcome: result });
}
