import type { ALAckPayload, ALNackPayload, ALPendingAckSnapshot } from '../../al-contracts/al-control.ts';
import type { ALStoreDurability } from '../../al-contracts/al-policy.ts';
import type { NormalizedALRuntimeStoreRetentionConfig } from '../ALStoreRetention.ts';
import type {
    ALInboundAdmissionObservations,
    ALInboundAdmissionRead,
    ALInboundBufferedReleaseReadDto,
    ALInboundControlOwnerIndex,
    ALInboundMessageOwner,
    ALInboundSupersedenceReadState,
    ProviderBackedALInboundAdmissionStore,
    ReadALInboundMessageInput
} from './al-inbound-admission-store.ts';
import type { ALInboundResolvedDeliverySnapshot } from './al-inbound-ordering-validation.ts';

/** What one read session of an arriving copy observed, before the store shapes it into the admission's read. */
export interface ToALInboundAdmissionReadInput {
    readonly namespace: string;
    readonly request: ReadALInboundMessageInput;
    readonly messageOwner: ALInboundMessageOwner | undefined;
    readonly storedMessage: Readonly<{ retained: boolean; }>;
    readonly dedupExpiresAt: number | undefined;
    readonly claim: ALInboundAdmissionObservations['claim'];
    readonly ordering: ProviderBackedALInboundAdmissionStore.OrderingRead;
    readonly supersedence: ALInboundSupersedenceReadState;
    readonly deliveryProgress: ALInboundAdmissionObservations['deliveryProgress'];
    readonly pendingAck: ALPendingAckSnapshot | undefined;
    readonly acks: readonly ALAckPayload[];
    readonly nacks: readonly ALNackPayload[];
    readonly controlOwners: ALInboundControlOwnerIndex | undefined;
    readonly orderingTrackTtlMs: number;
    readonly supersedenceTrackTtlMs: number;
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    readonly durability: ALStoreDurability;
}

export function toALInboundAdmissionRead(observed: ToALInboundAdmissionReadInput): ALInboundAdmissionRead {
    const { msg, source, nowMs, prePlan, selfPeerId, orderingObserver } = observed.request;
    const { ordering, supersedence, dedupExpiresAt, claim, pendingAck, acks, nacks, controlOwners } = observed;
    return {
        namespace: observed.namespace,
        msg,
        selfPeerId,
        orderingObserver,
        fromPeerId: source.kind === 'trusted-server' ? msg.id.senderId : source.peerId,
        source,
        prePlan,
        nowMs,
        observations: {
            msgId: msg.id.msgId,
            senderId: msg.id.senderId,
            messageOwner: observed.messageOwner,
            dedup: { key: prePlan.dedupKey, expiresAtTimestamp: dedupExpiresAt },
            claim,
            ordering: ordering.trackKey === undefined
                ? undefined
                : {
                    trackKey: ordering.trackKey,
                    snapshot: ordering.snapshot,
                    buffered: ordering.buffered,
                    evicted: ordering.evicted
                },
            buffered: undefined,
            deliveryProgress: observed.deliveryProgress,
            supersedence,
            pendingAck,
            acks,
            nacks,
            controlOwners,
            storedMessage: observed.storedMessage
        },
        pendingAck,
        acks,
        nacks,
        controlOwners,
        supersedence,
        dedupExpiresAt,
        claimHolderPeerId: claim?.holderPeerId,
        orderingTrackKey: ordering.trackKey,
        orderingSnapshot: ordering.snapshot,
        orderingTrackEvicted: ordering.evicted,
        orderingTrackTtlMs: observed.orderingTrackTtlMs,
        supersedenceTrackTtlMs: observed.supersedenceTrackTtlMs,
        retention: observed.retention,
        durability: observed.durability,
        bufferedSnapshots: ordering.buffered
    };
}

export interface ToALInboundBufferedReleaseReadDtoInput {
    readonly namespace: string;
    readonly nowMs: number;
    readonly snapshot: ALInboundResolvedDeliverySnapshot;
    readonly messageOwner: ALInboundMessageOwner;
    readonly deliveryProgress: ALInboundAdmissionObservations['deliveryProgress'];
    readonly supersedence: ALInboundSupersedenceReadState;
    readonly pendingAck: ALPendingAckSnapshot | undefined;
    readonly acks: readonly ALAckPayload[];
    readonly nacks: readonly ALNackPayload[];
    readonly controlOwners: ALInboundControlOwnerIndex | undefined;
    readonly orderingTrackTtlMs: number;
    readonly supersedenceTrackTtlMs: number;
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    readonly durability: ALStoreDurability;
}

export function toALInboundBufferedReleaseReadDto(
    observed: ToALInboundBufferedReleaseReadDtoInput
): ALInboundBufferedReleaseReadDto {
    const { snapshot, messageOwner, supersedence, pendingAck, acks, nacks, controlOwners } = observed;
    return {
        kind: 'buffered-release',
        orderingTrackTtlMs: observed.orderingTrackTtlMs,
        namespace: observed.namespace,
        nowMs: observed.nowMs,
        source: messageOwner.source,
        observations: {
            msgId: snapshot.msg.id.msgId,
            senderId: snapshot.msg.id.senderId,
            messageOwner,
            dedup: undefined,
            claim: undefined,
            ordering: undefined,
            buffered: snapshot,
            deliveryProgress: observed.deliveryProgress,
            supersedence,
            pendingAck,
            acks,
            nacks,
            controlOwners,
            storedMessage: undefined
        },
        snapshot,
        supersedence,
        supersedenceTrackTtlMs: observed.supersedenceTrackTtlMs,
        pendingAck,
        controlOwners,
        retention: observed.retention,
        durability: observed.durability
    };
}
