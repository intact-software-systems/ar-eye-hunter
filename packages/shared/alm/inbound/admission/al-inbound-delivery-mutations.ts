import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type {
    ALDedupAlgo,
    ALDedupOptions,
    ALEffectiveAlgorithm,
    ALQosEffectivePolicy
} from '../../../al-contracts/al-policy.ts';
import type { ALOrderingObservation } from '../../../al-contracts/al-runtime.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { computeALReceiptRetentionExpiryMs } from '../../delivery/compute-al-receipt-retention-expiry-ms.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundBufferedReleaseReadDto,
    ALInboundMessageReadDto,
    ALInboundUndeliveredOwnerMutation
} from '../al-inbound-admission-store.ts';
import type { ALInboundResolvedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';
import { computeALInboundLiveIdMarkerExpiryMs } from '../lane/al-inbound-live-id-marker.ts';
import {
    computeALInboundSlotExpiryMs,
    toALInboundRecordedCopyMutation
} from './al-inbound-buffered-copy-carriers.ts';
import { computeALInboundWaitedSeq, toALInboundObservationPastDeleted } from './al-inbound-delivery-progress.ts';
import { isALInboundDeliveringPlan } from './al-inbound-not-subscribed-plan.ts';

export interface ComputeALInboundDedupExpiryInput {
    readonly nowMs: number;
    readonly dedup: ALEffectiveAlgorithm<ALDedupAlgo, ALDedupOptions>;
    /** The message's own deadline; undefined when it names none, which keeps the window. */
    readonly messageDeadlineAtMs: number | undefined;
    readonly msgOwnerTtlMs: number;
}

/** The provenance, ordering, dedup and claim rows an admitted message owns; its claim lasts as long as the message. */
export function toALInboundAdmittedMessageMutations(
    read: ALInboundMessageReadDto
): readonly ALInboundAdmissionMutation[] {
    const messageDeadlineAtMs = resolveALMessageExpireAtMs(read.msg, read.plan.effective);
    const deadlineAtMs = messageDeadlineAtMs ?? read.nowMs + read.retention.durableEffectTtlMs;
    const mutations: ALInboundAdmissionMutation[] = [
        {
            kind: 'set-msg-owner',
            value: {
                msgId: read.msg.id.msgId,
                senderId: read.msg.id.senderId,
                source: read.source,
                supersedenceKey: read.plan.supersedence.key ?? null,
                deliveredLocally: isALInboundDeliveringPlan(read.plan)
            },
            expireAtTimestamp: computeALInboundMessageOwnerExpiryMs(read, deadlineAtMs)
        }
    ];
    if (read.orderingAcceptance.observation.trackKey && read.orderingAcceptance.nextSnapshot) {
        mutations.push({
            kind: 'set-ordering',
            trackKey: read.orderingAcceptance.observation.trackKey,
            snapshot: read.orderingAcceptance.nextSnapshot
        });
    }
    mutations.push({
        kind: 'set-dedup',
        dedupKey: read.plan.dedupKey,
        expireAtTimestamp: computeALInboundDedupExpiryMs({
            nowMs: read.nowMs,
            dedup: read.plan.effective.dedup,
            messageDeadlineAtMs,
            msgOwnerTtlMs: read.retention.msgOwnerTtlMs
        })
    });
    if (read.observations.claim !== undefined) {
        mutations.push({
            kind: 'set-claim',
            claimKey: read.observations.claim.key,
            holderPeerId: read.fromPeerId,
            expireAtTimestamp: deadlineAtMs
        });
    }
    return mutations;
}

function computeALInboundMessageOwnerExpiryMs(
    read: ALInboundMessageReadDto | ALInboundBufferedReleaseReadDto,
    deadlineAtMs: number
): number {
    return read.durability === 'volatile'
        ? computeALReceiptRetentionExpiryMs(deadlineAtMs)
        : read.nowMs + read.retention.msgOwnerTtlMs;
}

/** The owner row a buffered message's release writes lasts its message, and at least the owner row's own lifetime. */
export function computeALInboundReleasedOwnerExpiryMs(
    read: ALInboundMessageReadDto | ALInboundBufferedReleaseReadDto,
    msg: ALMessage,
    effective: ALQosEffectivePolicy
): number {
    const deadlineAtMs = resolveALMessageExpireAtMs(msg, effective) ?? read.nowMs + read.retention.durableEffectTtlMs;
    return Math.max(computeALInboundMessageOwnerExpiryMs(read, deadlineAtMs), deadlineAtMs);
}

/** A buffered message that ends without its release: its owner row restated by the release's rule. */
export function toALInboundUndeliveredOwnerMutation(
    read: ALInboundMessageReadDto | ALInboundBufferedReleaseReadDto,
    msg: ALMessage,
    effective: ALQosEffectivePolicy
): ALInboundUndeliveredOwnerMutation {
    const expireAtTimestamp = computeALInboundReleasedOwnerExpiryMs(read, msg, effective);
    return {
        kind: 'mark-msg-owner-undelivered',
        msgId: msg.id.msgId,
        senderId: msg.id.senderId,
        expireAtTimestamp,
        liveIdMarkerExpireAtTimestamp: computeALInboundLiveIdMarkerExpiryMs(read, effective, expireAtTimestamp)
    };
}

/**
 * Held to the deadline, a semantic key would drop new messages that share it, so only identity dedup
 * outlives the window; the message-owner lifetime caps the deadline term.
 */
export function computeALInboundDedupExpiryMs(input: ComputeALInboundDedupExpiryInput): number {
    const windowExpiryMs = input.nowMs + Math.max(0, input.dedup.opts.windowMs);
    if (input.dedup.algo === 'semantic-key' || input.messageDeadlineAtMs === undefined) {
        return windowExpiryMs;
    }
    const deadlineExpiryMs = Math.min(
        computeALReceiptRetentionExpiryMs(input.messageDeadlineAtMs),
        input.nowMs + input.msgOwnerTtlMs
    );
    return Math.max(windowExpiryMs, deadlineExpiryMs);
}

/** The buffered ordered-message slot, plus the older superseded slots this message replaces. */
export function toALInboundDeliveryMutations(
    read: ALInboundMessageReadDto
): readonly ALInboundAdmissionMutation[] {
    const plan = read.plan;
    const mutations = plan.localDelivery.deferred
        ? []
        : [
            ...toALInboundSupersedenceMutations(read.supersedenceAcceptance, {
                senderId: read.msg.id.senderId,
                supersedenceKey: plan.supersedence.key
            })
        ];
    if (
        (!plan.localDelivery.enabled && !plan.localDelivery.deferred) ||
        plan.orderingRuntime.trackKey === undefined || plan.orderingRuntime.seq === undefined
    ) {
        return mutations;
    }
    const replaced = toALInboundReplacedHeldSlots(read);
    for (const buffered of replaced) {
        mutations.push(
            { kind: 'delete-buffered', trackKey: buffered.trackKey, seq: buffered.seq },
            toALInboundUndeliveredOwnerMutation(read, buffered.msg, buffered.plan.effective)
        );
    }
    // Retain the existing ordered-message record until application delivery completes,
    // not merely until admission advances the contiguous sequence.
    const slot = {
        trackKey: plan.orderingRuntime.trackKey,
        seq: plan.orderingRuntime.seq,
        msg: read.msg,
        plan: { ...plan, orderingRuntime: toALInboundObservationPastDeleted(plan.orderingRuntime, replaced) },
        carrier: toALDeliveryCarrier(read.source),
        copyCarriers: [],
        completesThrough: plan.orderingRuntime.seq
    };
    mutations.push(
        toALInboundRecordedCopyMutation(read, slot, {
            ackToPeerId: plan.ack.toPeerId ?? null,
            retainUntilMs: Number.POSITIVE_INFINITY
        }),
        ...toALInboundRewrittenSlots(read, replaced)
    );
    return mutations;
}

/**
 * The older held slots of its supersedence key that a held newer message replaces; it deletes each. A slot is held while
 * no delivery row owns it. It is replaced only when the copy that waits on it is stored, or is the newer message: that
 * copy is rewritten to wait past it in this commit. A copy that arrived later would wait on a sequence no delivery
 * completes, so a held slot whose successor is not yet here is kept and delivered in its turn.
 */
function toALInboundReplacedHeldSlots(read: ALInboundMessageReadDto): readonly ALInboundResolvedDeliverySnapshot[] {
    const { plan } = read;
    const seq = plan.orderingRuntime.seq;
    if (!plan.localDelivery.deferred || !plan.supersedence.enabled || !plan.supersedence.key || seq === undefined) {
        return [];
    }
    const waitedSeqs = new Set([
        computeALInboundWaitedSeq(plan.orderingRuntime, seq),
        ...read.bufferedSnapshots.map((buffered) =>
            computeALInboundWaitedSeq(buffered.plan.orderingRuntime, buffered.seq)
        )
    ]);
    return read.bufferedSnapshots.filter((buffered) =>
        buffered.seq !== seq &&
        buffered.delivery === undefined &&
        waitedSeqs.has(buffered.seq) &&
        buffered.plan.supersedence.key === plan.supersedence.key &&
        isNewerMessage(read.msg, buffered.msg)
    );
}

/**
 * The other slots of the track this commit rewrites to wait on what they now follow. A slot that waited on a replaced
 * one waits on what that one waited on: no delivery will complete a deleted slot's sequence, so the slot after it steps
 * over it when its own predecessor completes. A slot this commit releases at a position below what it waited on waits
 * on that position, as the bounded hold's entry releases a copy past expired ones and the WS server releases a stored
 * copy below the one released past it (D1106): the sequence it waited on will never be delivered.
 */
export function toALInboundRewrittenSlots(
    read: ALInboundMessageReadDto,
    replaced: readonly ALInboundResolvedDeliverySnapshot[]
): readonly ALInboundAdmissionMutation[] {
    const releasedAt = toALInboundReleasePositions(read);
    return read.bufferedSnapshots.flatMap((buffered): ALInboundAdmissionMutation[] => {
        const pastDeleted = toALInboundObservationPastDeleted(buffered.plan.orderingRuntime, replaced);
        const orderingRuntime = toALInboundObservationReleasedAt(
            pastDeleted,
            buffered.seq,
            releasedAt.get(buffered.seq)
        );
        if (replaced.includes(buffered) || orderingRuntime === buffered.plan.orderingRuntime) {
            return [];
        }
        const { ownerRetainUntilMs, ...slot } = buffered;
        const rewritten = { ...slot, plan: { ...slot.plan, orderingRuntime } };
        return [{
            kind: 'set-buffered',
            snapshot: rewritten,
            expireAtTimestamp: computeALInboundSlotExpiryMs(read, rewritten, ownerRetainUntilMs)
        }];
    });
}

/**
 * A released slot's observation, waiting on the position `releasedAt` its release reached it from where it waited on a
 * higher sequence: that sequence will never be delivered. Unchanged when it was not released, or waited no higher.
 */
function toALInboundObservationReleasedAt(
    observation: ALOrderingObservation,
    seq: number,
    releasedAt: number | undefined
): ALOrderingObservation {
    return releasedAt !== undefined && computeALInboundWaitedSeq(observation, seq) > releasedAt
        ? { ...observation, status: 'omitted', priorSeq: releasedAt }
        : observation;
}

/**
 * The position each copy this commit releases is released at: the copy released before it, or the track's position for
 * the lowest. The arriving copy is one of them, after any stored copy the WS server releases before it (D1106). A
 * released sequence with no stored slot (deleted by a newer message of its key, or expired) is no position: no delivery
 * will complete it. A held copy releases nothing, so no slot this commit replaces is among them.
 */
function toALInboundReleasePositions(read: ALInboundMessageReadDto): ReadonlyMap<number, number> {
    const { observation } = read.orderingAcceptance;
    if (read.plan.localDelivery.deferred || observation.seq === undefined) {
        return new Map();
    }
    const storedSeqs = new Set([...read.bufferedSnapshots.map((buffered) => buffered.seq), observation.seq]);
    const releasedSeqs = [...new Set([...observation.releasableSeqs, observation.seq])]
        .filter((seq) => storedSeqs.has(seq))
        .sort((a, b) => a - b);
    const fromSeq = read.orderingSnapshot?.lastContiguousSeq ?? 0;
    return new Map(releasedSeqs.map((released, index) => [released, index === 0 ? fromSeq : releasedSeqs[index - 1]!]));
}

/** The stream a message's supersedence rows belong to: its sender's, under the key its plan names. */
export interface ALInboundSupersedenceStream {
    readonly senderId: string;
    readonly supersedenceKey: string | undefined;
}

export function toALInboundSupersedenceMutations(
    acceptance: ALInboundMessageReadDto['supersedenceAcceptance'],
    stream: ALInboundSupersedenceStream
): readonly ALInboundAdmissionMutation[] {
    const { senderId, supersedenceKey } = stream;
    if (!acceptance?.latestWrite || !supersedenceKey) {
        return [];
    }
    return [
        { kind: 'set-supersedence-latest', senderId, supersedenceKey, value: acceptance.latestWrite },
        ...acceptance.replacementWrites.map((replacement): ALInboundAdmissionMutation => ({
            kind: 'set-supersedence-replacement',
            senderId,
            msgId: replacement.msgId,
            value: replacement.value
        }))
    ];
}

function isNewerMessage(
    candidate: ALMessage,
    existing: ALMessage
): boolean {
    const candidateSeq = candidate.ordering?.seq;
    const existingSeq = existing.ordering?.seq;

    if (candidateSeq !== undefined || existingSeq !== undefined) {
        const seqComparison = (candidateSeq ?? Number.NEGATIVE_INFINITY) -
            (existingSeq ?? Number.NEGATIVE_INFINITY);
        if (seqComparison !== 0) {
            return seqComparison > 0;
        }
    }

    return (candidate.audit?.createdTs ?? candidate.id.ts) > (existing.audit?.createdTs ?? existing.id.ts);
}
