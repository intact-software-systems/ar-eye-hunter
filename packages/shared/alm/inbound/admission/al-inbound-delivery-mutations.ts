import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import {
    resolveALMessageExpireAtMs,
    type ALDedupAlgo,
    type ALDedupOptions,
    type ALEffectiveAlgorithm
} from '../../../al-contracts/al-policy.ts';
import { computeALReceiptRetentionExpiryMs } from '../../delivery/compute-al-receipt-retention-expiry-ms.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundBufferedReleaseReadDto,
    ALInboundMessageReadDto
} from '../al-inbound-admission-store.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';
import { toALInboundRecordedCopyMutation } from './al-inbound-buffered-copy-carriers.ts';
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
    read: ALInboundMessageReadDto,
    originAuthenticated: boolean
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
                deliveredLocally: isALInboundDeliveringPlan(read.plan),
                originAuthenticated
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

export function computeALInboundMessageOwnerExpiryMs(
    read: ALInboundMessageReadDto | ALInboundBufferedReleaseReadDto,
    deadlineAtMs: number
): number {
    return read.durability === 'volatile'
        ? computeALReceiptRetentionExpiryMs(deadlineAtMs)
        : read.nowMs + read.retention.msgOwnerTtlMs;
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
    if (plan.localDelivery.deferred && plan.supersedence.enabled && plan.supersedence.key) {
        for (const buffered of read.bufferedSnapshots) {
            if (
                buffered.seq !== plan.orderingRuntime.seq &&
                buffered.plan.supersedence.key === plan.supersedence.key &&
                isNewerMessage(read.msg, buffered.msg)
            ) {
                mutations.push({ kind: 'delete-buffered', trackKey: buffered.trackKey, seq: buffered.seq });
            }
        }
    }
    // Retain the existing ordered-message record until application delivery completes,
    // not merely until admission advances the contiguous sequence.
    const slot = {
        trackKey: plan.orderingRuntime.trackKey,
        seq: plan.orderingRuntime.seq,
        msg: read.msg,
        plan,
        carrier: toALDeliveryCarrier(read.source),
        copyCarriers: [],
        completesThrough: plan.orderingRuntime.seq
    };
    mutations.push(
        toALInboundRecordedCopyMutation(read, slot, {
            ackToPeerId: plan.ack.toPeerId ?? null,
            retainUntilMs: Number.POSITIVE_INFINITY
        })
    );
    return mutations;
}

/**
 * A latest-wins row belongs to one sender's stream: the key the application named, under the sender that wrote it, so
 * another sender naming the same key starts a stream of its own.
 */
export function toALInboundSupersedenceLatestKey(namespace: string, senderId: string, supersedenceKey: string): string {
    return `${namespace}:supersedence:latest:${senderId}:${supersedenceKey}`;
}

/** A replacement row marks one sender's message replaced; a `replacesMsgId` reaches only its own sender's messages. */
export function toALInboundSupersedenceReplacementKey(namespace: string, senderId: string, msgId: string): string {
    return `${namespace}:supersedence:replacement:${senderId}:${msgId}`;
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
