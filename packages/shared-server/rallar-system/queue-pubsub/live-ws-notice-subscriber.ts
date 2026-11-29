import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALMessageExpireAtMs } from '@shared/al-contracts/al-policy.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { GroupScope } from '@shared/api/group-types.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import {
    filterLiveWsRoomRecipientSessionIds,
    matchesLiveWsAudience,
    resolveLiveWsRoomGroupRef
} from './live-ws-audience.ts';
import {
    decodeLiveWsNotice,
    type LiveWsAudience,
    type LiveWsNotice,
    type LiveWsNoticeTransport
} from './live-ws-notice.ts';

export interface InstallLiveWsNoticeSubscriberInput {
    readonly transport: LiveWsNoticeTransport;
    readonly onSubscribed?: () => void;
    readonly channel: string;
    readonly publisherId: string;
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
    readonly message: ALMessage;
    readonly recipientSessionIds: readonly string[];
    readonly notice: LiveWsNotice;
    readonly audience: LiveWsAudience;
}

interface LiveWsDelivery {
    readonly message: ALMessage;
    readonly audience: LiveWsAudience;
}

export function installLiveWsNoticeSubscriber(input: InstallLiveWsNoticeSubscriberInput): Promise<void> {
    return input.transport.subscribe(input.channel, async (notice) => {
        try {
            await receiveLiveWsNotice(notice, input);
        }
        catch (error) {
            console.error('Live WS notice receive failed:', error);
        }
    }, input.onSubscribed);
}

async function receiveLiveWsNotice(
    value: LiveWsNotice,
    input: InstallLiveWsNoticeSubscriberInput
): Promise<void> {
    const notice = decodeLiveWsNotice(value, input.channel, input.nowMs());
    if (!notice || notice.publisherId === input.publisherId) {
        return;
    }

    const delivery = notice.delivery === 'inline'
        ? { message: notice.message, audience: notice.audience }
        : await readCanonicalLiveWsDelivery(notice, input.inboundStores, input.nowMs());
    if (!delivery || notice.expiresAtMs <= input.nowMs()) {
        return;
    }

    const candidates = delivery.audience.mode === 'broad'
        ? input.resolveBroadRecipientSessionIds(delivery.message)
        : delivery.audience.recipientSessionIds;
    const eligible = input.filterEligibleRecipientSessionIds(candidates, notice);
    if (eligible.length === 0) {
        return;
    }
    input.sendToTargetsWithResult({
        message: delivery.message,
        recipientSessionIds: eligible,
        notice,
        audience: delivery.audience
    });
}

async function readCanonicalLiveWsDelivery(
    notice: Extract<LiveWsNotice, { delivery: 'inbound-key'; }>,
    stores: InstallLiveWsNoticeSubscriberInput['inboundStores'],
    nowMs: number
): Promise<LiveWsDelivery | undefined> {
    const store = stores.find((candidate) => candidate.namespace === notice.inbound.namespace);
    if (!store || notice.audienceMode === 'principal') {
        return undefined;
    }
    const surface = await store.readDeliverySurface(notice.inbound.reference, nowMs);
    if (!surface || surface.source.kind !== 'ws-client') {
        return undefined;
    }
    const message = surface.msg;
    const canonicalExpiresAtMs = resolveALMessageExpireAtMs(message);
    if (
        message.id.senderId !== notice.inbound.reference.senderId ||
        message.id.msgId !== notice.inbound.reference.msgId ||
        surface.source.peerId !== message.id.senderId ||
        (canonicalExpiresAtMs !== undefined && canonicalExpiresAtMs < notice.expiresAtMs)
    ) {
        return undefined;
    }
    const audience = toRecoveredAudience(message, notice, surface.source);
    return audience && matchesLiveWsAudience(message, audience) ? { message, audience } : undefined;
}

function toRecoveredAudience(
    message: ALMessage,
    notice: Extract<LiveWsNotice, { delivery: 'inbound-key'; }>,
    source: Extract<ALInboundMessageRuntime.Source, { kind: 'ws-client'; }>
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

/** An RTC signal is bound to its sender's scope; a room unicast to its room's scope and its admitted audience. */
function toRecoveredPeerAudience(
    message: ALMessage,
    scope: GroupScope,
    source: Extract<ALInboundMessageRuntime.Source, { kind: 'ws-client'; }>
): LiveWsAudience | undefined {
    const targets = message.targets;
    if (targets?.mode !== 'unicast') {
        return undefined;
    }
    const isRtcSignal = message.route.topicId === AppTopics.rtcSignaling &&
        message.payload.typeId === AppTopics.rtcSignaling;
    const isAdmittedRoomUnicast = targets.groupRef !== undefined && isSameGroupScope(targets.groupRef, scope) &&
        source.groupRecipientPeerIds?.includes(targets.toPeerId) === true;
    const isRecovered = isRtcSignal
        ? isSameGroupScope(source.authenticatedScope, scope)
        : isAdmittedRoomUnicast;
    return isRecovered ? { mode: 'peer', recipientSessionIds: [targets.toPeerId] } : undefined;
}

/** The audience rebuilt from the stored admitted list leaves the origin's own session out, as the publisher's does. */
function toRecoveredRoomAudience(
    message: ALMessage,
    scope: GroupScope,
    source: Extract<ALInboundMessageRuntime.Source, { kind: 'ws-client'; }>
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
    { message, recipientSessionIds, notice, audience }: LiveWsNoticeSendInputDto
): void {
    service.sendToTargetsWithResult({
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
}
