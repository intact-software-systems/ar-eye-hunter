import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type {
    ALDedupAlgo,
    ALDedupOptions,
    ALEffectiveAlgorithm,
    ALQosEffectivePolicy
} from '../../../al-contracts/al-policy.ts';
import type { ALOrderingTrackSnapshot } from '../../../al-contracts/al-runtime.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { toALMessageCreatedAtMs } from '../../../al-contracts/expiry/to-al-message-created-at-ms.ts';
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
import { isALSessionConversation } from '../session-conversation/al-session-conversation.ts';
import { toALSessionDropped } from '../session-conversation/compute-al-session-telling.ts';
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

/**
 * The provenance, ordering, dedup and claim rows an admitted message owns; its claim lasts as long as the message. A
 * session's record stores a notice for each held copy the message replaces, in its place.
 */
export function toALInboundAdmittedMessageMutations(
    read: ALInboundMessageReadDto,
    replaced: readonly ALInboundResolvedDeliverySnapshot[]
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
            snapshot: toALInboundSnapshotPastReplaced(read, read.orderingAcceptance.nextSnapshot, replaced)
        });
    }
    mutations.push(...toALInboundDedupMutations(read, messageDeadlineAtMs));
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

/** A narrow resend that this peer only passes on writes neither row: its message may still come to be delivered here. */
function toALInboundDedupMutations(
    { msg, plan, nowMs, retention }: ALInboundMessageReadDto,
    messageDeadlineAtMs: number | undefined
): readonly ALInboundAdmissionMutation[] {
    const { senderId, resendsMsgId } = msg.id;
    const expireAtTimestamp = computeALInboundDedupExpiryMs({
        nowMs,
        dedup: plan.effective.dedup,
        messageDeadlineAtMs,
        msgOwnerTtlMs: retention.msgOwnerTtlMs
    });
    const dedup: ALInboundAdmissionMutation = { kind: 'set-dedup', dedupKey: plan.dedupKey, expireAtTimestamp };
    if (resendsMsgId === undefined) {
        return [dedup];
    }
    return isALInboundDeliveringPlan(plan)
        ? [dedup, { kind: 'set-resent', msgId: resendsMsgId, senderId, expireAtTimestamp }]
        : [];
}

/** What an owner row's lifetime is computed from: the store's durability and retention, and when it is written. */
export type ALInboundOwnerExpiryBasis = Pick<ALInboundMessageReadDto, 'durability' | 'nowMs' | 'retention'>;

function computeALInboundMessageOwnerExpiryMs(
    read: ALInboundOwnerExpiryBasis,
    deadlineAtMs: number
): number {
    return read.durability === 'volatile'
        ? computeALReceiptRetentionExpiryMs(deadlineAtMs)
        : read.nowMs + read.retention.msgOwnerTtlMs;
}

/** The owner row a buffered message's release writes lasts its message, and at least the owner row's own lifetime. */
export function computeALInboundReleasedOwnerExpiryMs(
    read: ALInboundOwnerExpiryBasis,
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

/** A dedup row outlives its window up to the message's deadline; the message-owner lifetime caps the deadline term. */
export function computeALInboundDedupExpiryMs(input: ComputeALInboundDedupExpiryInput): number {
    const windowExpiryMs = input.nowMs + Math.max(0, input.dedup.opts.windowMs);
    if (input.messageDeadlineAtMs === undefined) {
        return windowExpiryMs;
    }
    const deadlineExpiryMs = Math.min(
        computeALReceiptRetentionExpiryMs(input.messageDeadlineAtMs),
        input.nowMs + input.msgOwnerTtlMs
    );
    return Math.max(windowExpiryMs, deadlineExpiryMs);
}

function toALInboundSnapshotPastReplaced(
    read: ALInboundMessageReadDto,
    snapshot: ALOrderingTrackSnapshot,
    replaced: readonly ALInboundResolvedDeliverySnapshot[]
): ALOrderingTrackSnapshot {
    if (replaced.length === 0 || !isALSessionConversation(snapshot)) {
        return snapshot;
    }
    return toALSessionDropped(snapshot, {
        dropped: replaced.map((buffered) => ({
            seq: buffered.seq,
            message: { senderId: buffered.msg.id.senderId, msgId: buffered.msg.id.msgId }
        })),
        reason: 'held-message-replaced',
        carrier: toALDeliveryCarrier(read.source)
    });
}

/** The buffered ordered-message slot, plus the older superseded slots `replaced`, which this message replaces. */
export function toALInboundDeliveryMutations(
    read: ALInboundMessageReadDto,
    replaced: readonly ALInboundResolvedDeliverySnapshot[]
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
        ...toALInboundSlotsPastReplaced(read, replaced)
    );
    return mutations;
}

/**
 * The older held slots of its supersedence key that a held newer message replaces; it deletes each. A slot is held
 * while no delivery row owns it, and replaceable while its copy lives (`isPastLifetime`). It is replaced
 * only when the copy that waits on it is stored, or is the newer message: that copy is rewritten to wait past it in
 * this commit. A copy that arrived later would wait on a sequence no delivery completes, so a held slot whose successor
 * is not yet here is kept and delivered in its turn.
 */
export function toALInboundReplacedHeldSlots(
    read: ALInboundMessageReadDto
): readonly ALInboundResolvedDeliverySnapshot[] {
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
        !isPastLifetime(buffered, read.nowMs) &&
        waitedSeqs.has(buffered.seq) &&
        buffered.plan.supersedence.key === plan.supersedence.key &&
        isNewerMessage(read.msg, buffered.msg)
    );
}

/**
 * Whether a held copy's lifetime has ended. A session keeps the copy's slot one claim longer
 * (`computeALInboundSlotExpiryMs`), only so the copy is told: past its lifetime no newer copy of its key replaces it, as
 * when its slot ended at the lifetime.
 */
function isPastLifetime(copy: ALInboundResolvedDeliverySnapshot, nowMs: number): boolean {
    const expiresAtMs = resolveALMessageExpireAtMs(copy.msg, copy.plan.effective);
    return expiresAtMs !== undefined && expiresAtMs <= nowMs;
}

/**
 * The other slots of the track that waited on a replaced one, rewritten to wait on what it waited on: no delivery will
 * complete a deleted slot's sequence, so the slot after it steps over it when its own predecessor completes.
 */
function toALInboundSlotsPastReplaced(
    read: ALInboundMessageReadDto,
    replaced: readonly ALInboundResolvedDeliverySnapshot[]
): readonly ALInboundAdmissionMutation[] {
    return read.bufferedSnapshots.flatMap((buffered): ALInboundAdmissionMutation[] => {
        const orderingRuntime = toALInboundObservationPastDeleted(buffered.plan.orderingRuntime, replaced);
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

    return toALMessageCreatedAtMs(candidate) > toALMessageCreatedAtMs(existing);
}
