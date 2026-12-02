import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../al-contracts/al-message-resource-limits.ts';
import type { ALMessageHandlingPlan } from '../../al-contracts/al-policy.ts';
import {
    resolveALOrderingPriorSeq,
    type ALOrderingObservationStatus,
    type ALOrderingTrackSnapshot
} from '../../al-contracts/al-runtime.ts';
import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import type { ALBufferedOrderedMessageSnapshot } from '../al-runtime-state-stores.ts';
import { computeALOrderingObservation, type ALOrderingAcceptance } from '../compute-al-ordering-observation.ts';
import {
    acceptALSupersedenceObservation,
    computeALSupersedenceObservation,
    type ALSupersedenceAcceptance
} from '../compute-al-supersedence-observation.ts';
import { isALInboundDeliveringPlan } from './admission/al-inbound-not-subscribed-plan.ts';
import { toALOrderingTrackStartInput } from './admission/is-al-ordering-track-start-owed.ts';
import {
    resolveALOrderingObserverRole,
    type ALOrderingObserver
} from './admission/resolve-al-ordering-observer-role.ts';
import type {
    ALInboundAdmissionObservations,
    ALInboundBufferedReleaseReadDto,
    ALInboundDurableEffect,
    ALInboundPlanningObservations,
    ALInboundSupersedenceReadState
} from './al-inbound-admission-store.ts';
import type { ALInboundOrderedDeliveryRead } from './al-inbound-durable-effect-store.ts';
import type { ALInboundOrderedDelivery } from './al-inbound-ordered-delivery.ts';

export interface ALInboundPlannerSnapshot {
    readonly msg: ALMessage;
    readonly prePlan: ALMessageHandlingPlan;
    readonly nowMs: number;
    readonly selfPeerId: string;
    readonly orderingObserver: ALOrderingObserver;
    readonly orderingTrackKey: string | undefined;
    readonly orderingSnapshot: ALOrderingTrackSnapshot | undefined;
    /** Whether the store evicted the track's snapshot at its cap; never true beside a live snapshot. */
    readonly orderingTrackEvicted: boolean;
    readonly bufferedSnapshots: readonly ALBufferedOrderedMessageSnapshot[];
    readonly orderingTrackTtlMs: number;
    readonly dedupExpiresAt: number | undefined;
    /** Holds the owner row of the copy's id and sender; a read never returns one past its expiry. */
    readonly observations: Pick<ALInboundAdmissionObservations, 'messageOwner'>;
    /** Whether the in-memory lane's marker of the id and sender lives, which outlives an unreceipted owner row. */
    readonly liveIdMarked: boolean;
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
 * Why an arriving copy is a duplicate: a live dedup row of the key it names; only the live owner row or marker of its id
 * and sender (ruled 2026-11-29, S7), which a receipt answer tells apart; or, at a WS client, its own message the server
 * echoed back, which it never plans.
 */
export type ALInboundDuplicateCause = 'dedup-row' | 'live-id' | 'own-echo';

export interface ALInboundArrivalPlanningObservations extends ALInboundPlanningObservations {
    /** `undefined` for a copy that is no duplicate. */
    readonly duplicateCause: ALInboundDuplicateCause | undefined;
}

/**
 * A copy is a duplicate while its dedup row lives, or while the owner row or the live-id marker of its id and sender
 * lives, whatever dedup key it names; unless it is an origin-authenticated readmission over a first admission that was not
 * (`isALInboundOriginAuthenticatedReadmission`).
 */
export function computeALInboundPlanningObservations(
    read: ALInboundPlannerSnapshot,
    readmission: boolean
): ALInboundArrivalPlanningObservations {
    const duplicateCause = readmission ? undefined : resolveALInboundDuplicateCause(read);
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
                ts: read.msg.audit?.createdTs ?? read.msg.id.ts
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
    return read.observations.messageOwner === undefined && !read.liveIdMarked ? undefined : 'live-id';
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
                    ts: read.msg.audit?.createdTs ?? read.msg.id.ts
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
            ts: read.snapshot.msg.audit?.createdTs ?? read.snapshot.msg.id.ts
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
            evictedTrack: read.orderingTrackEvicted
        }),
        snapshot: read.orderingSnapshot,
        nowMs: read.nowMs,
        trackTtlMs: read.orderingTrackTtlMs,
        bufferedPriorSeqs: toBufferedPriorSeqs(read),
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

/** Each buffered copy's own prior for this receiver, from the record it carries. */
function toBufferedPriorSeqs(read: ALInboundPlannerSnapshot): Readonly<Record<number, number>> {
    const priorSeqs: Record<number, number> = {};
    for (const buffered of read.bufferedSnapshots) {
        const priorSeq = resolveALOrderingPriorSeq(buffered.msg, read.selfPeerId);
        if (priorSeq !== undefined) {
            priorSeqs[buffered.seq] = priorSeq;
        }
    }
    return priorSeqs;
}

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
): ALInboundOrderedDelivery.Readiness {
    const { orderedDelivery, seq } = read;
    if (seq <= orderedDelivery.completedThrough) {
        return { kind: 'completed', completedThrough: orderedDelivery.completedThrough };
    }
    const predecessor = orderedDelivery.predecessor;
    if (predecessor === undefined) {
        return { kind: 'ready' };
    }
    if (predecessor.kind === 'effect') {
        return { kind: 'waiting' };
    }
    return { kind: 'resync-required', completedThrough: orderedDelivery.completedThrough };
}
