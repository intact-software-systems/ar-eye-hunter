import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALAckPayload, ALNackPayload, ALPendingAckSnapshot } from '../../al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../al-contracts/al-message-resource-limits.ts';
import type { ALMessageHandlingPlan, ALStoreDurability } from '../../al-contracts/al-policy.ts';
import type { ALOrderingObservationStatus, ALOrderingTrackSnapshot } from '../../al-contracts/al-runtime.ts';
import { toALMessageCreatedAtMs } from '../../al-contracts/expiry/to-al-message-created-at-ms.ts';
import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import type { ALBufferedOrderedMessageSnapshot } from '../al-runtime-state-snapshots.ts';
import type { NormalizedALRuntimeStoreRetentionConfig } from '../ALStoreRetention.ts';
import {
    computeALOrderingObservation,
    type ALOrderingAcceptance,
    type ComputeALOrderingObservationInput
} from '../compute-al-ordering-observation.ts';
import {
    acceptALSupersedenceObservation,
    computeALSupersedenceObservation,
    type ALSupersedenceAcceptance
} from '../compute-al-supersedence-observation.ts';
import { toALInboundBufferedPriorSeqs } from './admission/al-inbound-delivery-progress.ts';
import { isALInboundDeliveringPlan } from './admission/al-inbound-not-subscribed-plan.ts';
import { toALOrderingTrackStartInput } from './admission/is-al-ordering-track-start-owed.ts';
import {
    resolveALOrderingObserverRole,
    type ALOrderingObserver
} from './admission/resolve-al-ordering-observer-role.ts';
import type {
    ALInboundAdmissionObservations,
    ALInboundAdmissionRead,
    ALInboundBufferedReleaseReadDto,
    ALInboundControlOwnerIndex,
    ALInboundDurableEffect,
    ALInboundMessageOwner,
    ALInboundPlanningObservations,
    ALInboundSupersedenceReadState,
    ProviderBackedALInboundAdmissionStore,
    ReadALInboundMessageInput
} from './al-inbound-admission-store.ts';
import type { ALInboundStoredMessageRetention } from './al-inbound-canonical-message.ts';
import type { ALInboundOrderedDeliveryRead } from './al-inbound-durable-effect-store.ts';
import type { ALInboundMessageRuntime } from './al-inbound-message-runtime.ts';
import type { ALInboundOrderedDelivery } from './al-inbound-ordered-delivery.ts';
import type { ALInboundResolvedDeliverySnapshot } from './al-inbound-ordering-validation.ts';
import { toALDeliveryCarrier, toALInboundSourcePeerId } from './al-inbound-source-validation.ts';
import { toALInboundFirstAdmission, type ALInboundLiveIdMarkerRead } from './lane/al-inbound-live-id-marker.ts';
import { toALSessionLiveHeldWaitedSeqs } from './session-conversation/al-session-conversation-read.ts';
import {
    isALSessionBrokenConversation,
    toALObservedOrderingSnapshot,
    type ALSessionBrokenConversation
} from './session-conversation/al-session-conversation.ts';
import { toALSessionCopyExpiresAtMs } from './session-conversation/resolve-al-session-delivery-end.ts';

export interface ALInboundPlannerSnapshot {
    readonly msg: ALMessage;
    readonly source: ALInboundMessageRuntime.Source;
    readonly prePlan: ALMessageHandlingPlan;
    readonly nowMs: number;
    readonly selfPeerId: string;
    readonly orderingObserver: ALOrderingObserver;
    readonly orderingTrackKey: string | undefined;
    readonly orderingSnapshot: ALOrderingTrackSnapshot | undefined;
    /** Whether the store evicted the track's snapshot at its cap; never true beside a live snapshot. */
    readonly orderingTrackEvicted: boolean;
    /** At a session, the broken record its track holds (`ALSessionBrokenConversation`); else `null`. */
    readonly orderingBroken: ALSessionBrokenConversation | null;
    readonly bufferedSnapshots: readonly ALBufferedOrderedMessageSnapshot[];
    /** How far the track's deliveries completed; 0 with no progress row. */
    readonly orderingCompletedThrough: number;
    readonly orderingTrackTtlMs: number;
    readonly dedupExpiresAt: number | undefined;
    /**
     * Holds the owner row of the copy's id and sender, and on the volatile lane its live-id marker, which outlives an
     * unreceipted owner row; a read never returns either past its expiry.
     */
    readonly observations: Pick<ALInboundAdmissionObservations, 'messageOwner' | 'liveIdMarker'>;
    /** The session holding a live claim on an exclusive message's resource key; never read for any other message. */
    readonly claimHolderPeerId: string | undefined;
    readonly supersedence: ALInboundSupersedenceReadState;
    readonly supersedenceTrackTtlMs: number;
}

/**
 * How a stored row plans its copy. A local delivery plans a copy this session admitted, so the hop it arrived over is
 * not judged again; a relay's forward plans it as arriving, judged again on the hop it came in over, which for a
 * retried forward is the parent it is retried from in place of the stored arrival peer.
 */
export interface ALInboundStoredCopyPlanning {
    readonly copy: ALInboundPlanningObservations['copy'];
    readonly retriedFromPeerId: string | undefined;
}

export const AL_INBOUND_LOCAL_DELIVERY_PLANNING: ALInboundStoredCopyPlanning = {
    copy: 'admitted',
    retriedFromPeerId: undefined
};

export interface ALInboundStoredPlannerSnapshot {
    readonly msg: ALMessage;
    readonly nowMs: number;
    readonly supersedenceKey: string | null;
    readonly supersedence: ALInboundSupersedenceReadState;
    readonly supersedenceTrackTtlMs: number;
}

/**
 * Why an arriving copy is a duplicate: a live dedup row of the key it names, or only the live owner row or marker of its
 * id and sender (ruled 2026-11-29, S7), which a receipt answer tells apart.
 */
export type ALInboundDuplicateCause = 'dedup-row' | 'live-id';

export interface ALInboundArrivalPlanningObservations extends ALInboundPlanningObservations {
    /** `undefined` for a copy that is no duplicate. */
    readonly duplicateCause: ALInboundDuplicateCause | undefined;
}

/**
 * A copy is a duplicate while its dedup row lives, or while the owner row or the live-id marker of its id and sender
 * lives, whatever dedup key it names.
 */
export function computeALInboundPlanningObservations(
    read: ALInboundPlannerSnapshot
): ALInboundArrivalPlanningObservations {
    const duplicateCause = resolveALInboundDuplicateCause(read);
    return {
        nowMs: read.nowMs,
        copy: 'arriving',
        dedupSeen: duplicateCause !== undefined,
        duplicateCause,
        claimHolderPeerId: read.claimHolderPeerId,
        orderingObservation: computeALInboundOrderingAcceptance(read, false).observation,
        supersedenceObservation: computeALSupersedenceObservation({
            supersedence: {
                key: read.prePlan.supersedence.key,
                msgId: read.msg.id.msgId,
                replacesMsgId: read.prePlan.supersedence.replacesMsgId,
                seq: read.msg.ordering?.seq,
                ts: toALMessageCreatedAtMs(read.msg)
            },
            latest: read.supersedence.latest,
            replacement: read.supersedence.replacement,
            nowMs: read.nowMs,
            trackTtlMs: read.supersedenceTrackTtlMs
        })
    };
}

function resolveALInboundDuplicateCause(read: ALInboundPlannerSnapshot): ALInboundDuplicateCause | undefined {
    if (read.dedupExpiresAt !== undefined && read.dedupExpiresAt > read.nowMs) {
        return 'dedup-row';
    }
    return toALInboundFirstAdmission(read.observations) === undefined ? undefined : 'live-id';
}

/** The drop code of a copy whose value, or a newer one, the store still records as admitted; empty for any other copy. */
export function toALInboundKeptValueCode(
    observations: ALInboundArrivalPlanningObservations
): Readonly<{ dropReasonCode?: 'duplicate' | 'superseded'; }> {
    if (observations.duplicateCause !== undefined) {
        return { dropReasonCode: 'duplicate' };
    }
    return observations.supersedenceObservation?.status === 'superseded' ? { dropReasonCode: 'superseded' } : {};
}

/** `copy` is the caller's: a stored copy is admitted for its local delivery, and arriving for a relay's forward of it. */
export function computeALInboundStoredPlanningObservations(
    read: ALInboundStoredPlannerSnapshot,
    copy: ALInboundPlanningObservations['copy']
): ALInboundPlanningObservations {
    return {
        nowMs: read.nowMs,
        copy,
        supersedenceObservation: read.supersedenceKey === null
            ? undefined
            : computeALSupersedenceObservation({
                supersedence: {
                    key: read.supersedenceKey,
                    msgId: read.msg.id.msgId,
                    seq: read.msg.ordering?.seq,
                    ts: toALMessageCreatedAtMs(read.msg)
                },
                latest: read.supersedence.latest,
                replacement: read.supersedence.replacement,
                nowMs: read.nowMs,
                trackTtlMs: read.supersedenceTrackTtlMs
            })
    };
}

/** A buffered slot holds a copy this session admitted, which it releases for local delivery. */
export function computeALInboundBufferedReleasePlanningObservations(
    read: ALInboundBufferedReleaseReadDto
): ALInboundPlanningObservations {
    return {
        nowMs: read.nowMs,
        copy: 'admitted',
        supersedenceObservation: computeALInboundBufferedReleaseSupersedenceAcceptance(read)?.observation
    };
}

export function toALInboundStoredCopyPlanning(
    payload: Extract<ALInboundDurableEffect, { kind: 'dispatch-local' | 'forward-message'; }>
): ALInboundStoredCopyPlanning {
    if (payload.kind === 'dispatch-local') {
        return AL_INBOUND_LOCAL_DELIVERY_PLANNING;
    }
    return { copy: 'arriving', retriedFromPeerId: payload.retryPeerIds === undefined ? undefined : payload.fromPeerId };
}

export function computeALInboundBufferedReleaseSupersedenceAcceptance(
    read: ALInboundBufferedReleaseReadDto
): ALSupersedenceAcceptance | undefined {
    if (!read.snapshot.plan.supersedence.enabled || !read.snapshot.plan.supersedence.key) {
        return undefined;
    }
    return acceptALSupersedenceObservation({
        supersedence: {
            key: read.snapshot.plan.supersedence.key,
            msgId: read.snapshot.msg.id.msgId,
            replacesMsgId: read.snapshot.plan.supersedence.replacesMsgId,
            seq: read.snapshot.msg.ordering?.seq,
            ts: toALMessageCreatedAtMs(read.snapshot.msg)
        },
        latest: read.supersedence.latest,
        replacement: read.supersedence.replacement,
        nowMs: read.nowMs,
        trackTtlMs: read.supersedenceTrackTtlMs
    });
}

export function computeALInboundOrderingAcceptance(
    read: ALInboundPlannerSnapshot,
    apply: boolean
): ALOrderingAcceptance {
    const ordering = computeALOrderingObservation({
        ...toALOrderingTrackStartInput({
            msg: read.msg,
            plan: read.prePlan,
            selfPeerId: read.selfPeerId,
            observer: read.orderingObserver,
            evictedTrack: read.orderingTrackEvicted
        }),
        snapshot: read.orderingSnapshot,
        nowMs: read.nowMs,
        trackTtlMs: read.orderingTrackTtlMs,
        ...toALInboundArrivalHeldCopies(read),
        sessionCopy: read.orderingObserver === 'addressed'
            ? {
                completedThrough: read.orderingCompletedThrough,
                broken: read.orderingBroken,
                stored: read.prePlan.localDelivery.enabled,
                expiresAtMs: toALSessionCopyExpiresAtMs(read.msg, read.prePlan.effective),
                carrier: toALDeliveryCarrier(read.source)
            }
            : undefined,
        apply,
        role: resolveALOrderingObserverRole({
            msg: read.msg,
            selfPeerId: read.selfPeerId,
            delivering: isALInboundDeliveringPlan(read.prePlan),
            observer: read.orderingObserver
        })
    });
    if (
        !read.prePlan.localDelivery.enabled ||
        !RETAINED_ORDERING_STATUSES.has(ordering.observation.status) ||
        canRetainOrderedMessage(read)
    ) {
        return ordering;
    }
    return {
        observation: { ...ordering.observation, status: 'resync-required', missingRanges: [], releasableSeqs: [] }
    };
}

/** The statuses that retain the copy in a buffered slot until its delivery: delivered now, or held for a gap. */
const RETAINED_ORDERING_STATUSES: ReadonlySet<ALOrderingObservationStatus> = new Set([
    'gap',
    'in-order',
    'entered',
    'omitted'
]);

/**
 * The held copies as an arrival's observer reads them: the WS server by the priors each names, a session by what each
 * waits on. An arrival at a session never reads the priors.
 */
function toALInboundArrivalHeldCopies(
    read: ALInboundPlannerSnapshot
): Pick<ComputeALOrderingObservationInput, 'bufferedPriorSeqs' | 'liveHeldWaitedSeqs'> {
    if (read.orderingObserver === 'addressed') {
        return {
            bufferedPriorSeqs: {},
            liveHeldWaitedSeqs: toALSessionLiveHeldWaitedSeqs(read.bufferedSnapshots)
        };
    }
    return {
        bufferedPriorSeqs: toALInboundBufferedPriorSeqs({
            buffered: read.bufferedSnapshots,
            bufferedSeqs: read.orderingSnapshot?.bufferedSeqs ?? [],
            selfPeerId: read.selfPeerId,
            lastContiguousSeq: read.orderingSnapshot?.lastContiguousSeq ?? 0
        }),
        liveHeldWaitedSeqs: {}
    };
}

/**
 * Counts every live slot of the track, a copy past its lifetime that a session keeps a claim longer included: the copy
 * that closes their gap releases each in its one commit, which holds at most `collectionEntries` effects.
 */
function canRetainOrderedMessage(read: ALInboundPlannerSnapshot): boolean {
    if (read.bufferedSnapshots.length >= AL_MESSAGE_RESOURCE_LIMITS.bufferedMessages) {
        return false;
    }
    let bytes = computeUtf8ByteLength(JSON.stringify(read.msg));
    for (const buffered of read.bufferedSnapshots) {
        bytes += computeUtf8ByteLength(JSON.stringify(buffered.msg));
        if (bytes > AL_MESSAGE_RESOURCE_LIMITS.bufferedBytes) {
            return false;
        }
    }
    return bytes <= AL_MESSAGE_RESOURCE_LIMITS.bufferedBytes;
}

export interface ALInboundPredecessorRead {
    readonly orderedDelivery: ALInboundOrderedDeliveryRead;
    readonly seq: number;
}

export function computeALInboundPredecessorReadiness(
    read: ALInboundPredecessorRead
): ALInboundOrderedDelivery.TrackReadiness {
    const { orderedDelivery, seq } = read;
    if (seq <= orderedDelivery.completedThrough) {
        return { kind: 'completed', completedThrough: orderedDelivery.completedThrough };
    }
    const predecessor = orderedDelivery.predecessor;
    if (predecessor === undefined) {
        return { kind: 'ready', readyThrough: orderedDelivery.completedThrough };
    }
    if (predecessor.kind === 'effect') {
        return { kind: 'waiting' };
    }
    if (predecessor.kind === 'unfinished') {
        return predecessor;
    }
    return { kind: 'resync-required', completedThrough: orderedDelivery.completedThrough };
}

/** The read one session of an arriving copy observed, shaped into the admission's read and its planner snapshot. */
export interface ToALInboundAdmissionReadInput {
    readonly namespace: string;
    readonly request: ReadALInboundMessageInput;
    readonly messageOwner: ALInboundMessageOwner | undefined;
    readonly storedMessage: ALInboundStoredMessageRetention;
    readonly liveIdMarker: ALInboundLiveIdMarkerRead | undefined;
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
        fromPeerId: toALInboundSourcePeerId(source, msg),
        source,
        prePlan,
        nowMs,
        observations: toALInboundAdmissionObservations(observed),
        pendingAck,
        acks,
        nacks,
        controlOwners,
        supersedence,
        dedupExpiresAt,
        claimHolderPeerId: claim?.holderPeerId,
        orderingTrackKey: ordering.trackKey,
        orderingSnapshot: toALObservedOrderingSnapshot(ordering.snapshot, orderingObserver),
        orderingTrackEvicted: ordering.evicted,
        orderingBroken: toALSessionBroken(ordering.snapshot, orderingObserver),
        orderingTrackTtlMs: observed.orderingTrackTtlMs,
        supersedenceTrackTtlMs: observed.supersedenceTrackTtlMs,
        retention: observed.retention,
        durability: observed.durability,
        bufferedSnapshots: ordering.buffered,
        orderingCompletedThrough: observed.deliveryProgress?.value?.completedThrough ?? 0
    };
}

function toALInboundAdmissionObservations(observed: ToALInboundAdmissionReadInput): ALInboundAdmissionObservations {
    const { msg, prePlan } = observed.request;
    const { ordering, supersedence, dedupExpiresAt, claim, pendingAck, acks, nacks, controlOwners } = observed;
    return {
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
                evicted: ordering.evicted,
                orderingObserver: ordering.orderingObserver,
                unreadable: ordering.unreadable
            },
        buffered: undefined,
        deliveryProgress: observed.deliveryProgress,
        supersedence,
        pendingAck,
        acks,
        nacks,
        controlOwners,
        storedMessage: observed.storedMessage,
        liveIdMarker: observed.liveIdMarker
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
            storedMessage: undefined,
            liveIdMarker: undefined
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

/** A live broken record at a session (`ALSessionBrokenConversation`); `null` for any other read. */
function toALSessionBroken(
    snapshot: ALOrderingTrackSnapshot | undefined,
    observer: ALOrderingObserver
): ALSessionBrokenConversation | null {
    return observer === 'addressed' && isALSessionBrokenConversation(snapshot) ? snapshot : null;
}
