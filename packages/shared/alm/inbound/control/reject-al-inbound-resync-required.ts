import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALOrderingTrackKey, type ALOrderingObservation } from '../../../al-contracts/al-runtime.ts';
import { NonRetryableException } from '../../../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { validateALInboundCommitBundle } from '../admission/validate-al-inbound-commit-bundle.ts';
import type { ALInboundBufferedReleaseReadDto } from '../al-inbound-admission-store.ts';
import type { ALInboundEffectIntent } from '../al-inbound-effect-intent.ts';
import type { ALInboundOrderedDelivery } from '../al-inbound-ordered-delivery.ts';
import { toALInboundResyncCursor } from '../al-inbound-resync-required.ts';
import { toALDeliveryCarrier, toALInboundSourcePeerId } from '../al-inbound-source-validation.ts';
import { prepareALInboundCommitBundle, readALInboundEffectFacts } from '../prepare-al-inbound-commit-bundle.ts';
import { resolveALInboundSignFailurePolicy } from '../receipt-proof/is-al-inbound-recipient-receipt.ts';
import { signALInboundReceiptControls } from '../receipt-proof/sign-al-inbound-receipt-controls.ts';

type ALInboundResyncDependencies = Pick<
    ALInboundOrderedDelivery.Dependencies,
    | 'admissionStore'
    | 'clock'
    | 'orderingObserver'
    | 'effectPreparation'
    | 'readGapNackRelayHops'
    | 'receiptProofs'
    | 'diagnostics'
    | 'signal'
    | 'onResyncRequired'
>;

/** One rejection as it commits and is told: the message, the release surface it was read from, and its ordering. */
interface ALInboundResyncRejection {
    readonly dependencies: ALInboundResyncDependencies;
    readonly msg: ALMessage;
    readonly read: ALInboundBufferedReleaseReadDto;
    readonly ordering: ALOrderingObservation;
}

/**
 * Commits a NACK telling the sender the receiver can no longer order `msg`'s track, while the track's progress is still
 * `completedThrough`; a progress that moved, or a lost or aborted write, answers `retry`. Once it commits, the owner is
 * told, and the work ends `NonRetryableException`.
 */
export async function rejectALInboundResyncRequired(
    dependencies: ALInboundResyncDependencies,
    msg: ALMessage,
    completedThrough: number
): Promise<'retry'> {
    const trackKey = toALOrderingTrackKey(msg);
    const seq = msg.ordering?.seq;
    if (trackKey === undefined || seq === undefined) {
        throw new NonRetryableException('Inbound message cannot be delivered');
    }
    const read = await dependencies.admissionStore.readBufferedRelease({
        trackKey,
        seq,
        nowMs: dependencies.clock.nowMs()
    });
    if (read === undefined) {
        throw new NonRetryableException('Inbound ordered delivery requires resynchronization');
    }
    if ((read.observations.deliveryProgress?.value?.completedThrough ?? 0) !== completedThrough) {
        return 'retry';
    }
    const ordering: ALOrderingObservation = {
        status: 'resync-required',
        trackKey,
        seq,
        missingRanges: [],
        releasableSeqs: []
    };
    if (await commitResyncRequired({ dependencies, msg, read, ordering }) === 'conflict') {
        return 'retry';
    }
    recordResyncRequired({
        dependencies,
        msg,
        read,
        ordering: { ...ordering, lastContiguousSeq: completedThrough, expectedSeq: completedThrough + 1 }
    });
    throw new NonRetryableException('Inbound ordered delivery requires resynchronization');
}

/** Commits the resynchronization NACK; a disposed owner commits nothing and reads as a conflict. */
async function commitResyncRequired(rejection: ALInboundResyncRejection): Promise<'committed' | 'conflict'> {
    const { dependencies, msg, read, ordering } = rejection;
    const computed = prepareALInboundCommitBundle({
        read,
        orderingObserver: dependencies.orderingObserver,
        facts: readALInboundEffectFacts(
            read.nowMs,
            dependencies.effectPreparation,
            () => dependencies.readGapNackRelayHops(msg, [])
        ),
        mutations: [],
        effects: [toResyncRequiredNackEffect(msg, read, ordering)]
    });
    const validated = validateALInboundCommitBundle(computed, read.namespace, 'witnessed');
    if (validated.left) {
        throw new NonRetryableException(validated.left.message);
    }
    const signed = await signALInboundReceiptControls({
        bundle: validated.right!,
        namespace: read.namespace,
        receiptProofs: dependencies.receiptProofs,
        signFailure: resolveALInboundSignFailurePolicy(msg),
        diagnostics: dependencies.diagnostics
    });
    if (dependencies.signal.aborted || await dependencies.admissionStore.commitBundle(signed) === 'conflict') {
        return 'conflict';
    }
    return 'committed';
}

/** After the NACK commits, so the owner is told of a resynchronization the sender is already told of. */
function recordResyncRequired(rejection: ALInboundResyncRejection): void {
    const { dependencies, msg, read, ordering } = rejection;
    const cursor = toALInboundResyncCursor({ msg, observation: ordering, carrier: toALDeliveryCarrier(read.source) });
    if (cursor !== undefined) {
        dependencies.onResyncRequired?.({ msg, cursor });
    }
}

/** The NACK the rejection commits, so the sender learns the receiver can no longer order this track. */
function toResyncRequiredNackEffect(
    msg: ALMessage,
    read: ALInboundBufferedReleaseReadDto,
    ordering: ALOrderingObservation
): ALInboundEffectIntent {
    return {
        effectId: `resync:${encodeURIComponent(msg.id.senderId)}:${encodeURIComponent(msg.id.msgId)}`,
        expireAtTimestamp: read.nowMs + read.retention.durableEffectTtlMs,
        carrier: toALDeliveryCarrier(read.source),
        payload: {
            kind: 'send-nack',
            toPeerId: toALInboundSourcePeerId(read.source, msg),
            msgId: msg.id.msgId,
            reason: 'resync-required',
            ordering,
            gapRequestNumber: undefined
        }
    };
}
