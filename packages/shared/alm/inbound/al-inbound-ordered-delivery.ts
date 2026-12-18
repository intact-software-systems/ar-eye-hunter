import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import type { ALMessageDropReasonCode, ALMessageHandlingPlan } from '../../al-contracts/al-policy.ts';
import { toALOrderingTrackKey, type ALOrderingObservation } from '../../al-contracts/al-runtime.ts';
import { resolveALMessageExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { NonRetryableException } from '../../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { toALInboundUndeliveredOwnerMutation } from './admission/al-inbound-delivery-mutations.ts';
import {
    computeALInboundDeliveryCompletion,
    type ALInboundDeliveryCompletion
} from './admission/al-inbound-delivery-progress.ts';
import {
    computeALInboundBufferedRelease,
    type ALInboundBufferedRelease
} from './admission/compute-al-inbound-admission.ts';
import { retryALInboundLostWrite } from './admission/retry-al-inbound-lost-write.ts';
import { validateALInboundCommitBundle } from './admission/validate-al-inbound-commit-bundle.ts';
import type { ALInboundBufferedReleaseReadDto, ALInboundCommitBundle } from './al-inbound-admission-store.ts';
import type { ALInboundUnfinishedPredecessor } from './al-inbound-durable-effect-store.ts';
import {
    resolveALInboundUndeliveredDisposition,
    shouldRetryALInboundDelivery,
    type ALInboundEffectIntent
} from './al-inbound-effect-intent.ts';
import type { ALInboundMessageRuntime } from './al-inbound-message-runtime.ts';
import {
    computeALInboundBufferedReleasePlanningObservations,
    computeALInboundPredecessorReadiness
} from './al-inbound-planner-snapshot.ts';
import { toALInboundResyncCursor } from './al-inbound-resync-required.ts';
import type { ALInboundDispatchDisposition } from './al-inbound-runtime-diagnostics.ts';
import {
    isAuthorizedStoredWsClientDelivery,
    toALDeliveryCarrier,
    toALInboundSourcePeerId
} from './al-inbound-source-validation.ts';
import {
    prepareALInboundCommitBundle,
    readALInboundEffectFacts
} from './prepare-al-inbound-commit-bundle.ts';
import { resolveALInboundSignFailurePolicy } from './receipt-proof/is-al-inbound-recipient-receipt.ts';
import { signALInboundReceiptControls } from './receipt-proof/sign-al-inbound-receipt-controls.ts';
import { toALInboundDroppedSkipReason } from './session-conversation/al-inbound-ordering-skip.ts';
import type { ALInboundConversationLook } from './session-conversation/al-session-conversation-look.ts';
import type { ALSessionDropped } from './session-conversation/compute-al-session-telling.ts';

/** One completion attempt: `conflict` when its write lost, so the next attempt reads and decides again. */
type ALInboundCompletionAttempt = ALInboundOrderedDelivery.Completion | 'conflict';

/** One release attempt's answer: `conflict` when its write lost, so the next attempt reads and decides again. */
type ALInboundReleaseAttempt = ALInboundOrderedDelivery.ReleaseResult | 'conflict';

export namespace ALInboundOrderedDelivery {
    /** Where a track's delivery progress stands, as a completion wrote it or a read found it. */
    export interface Position {
        readonly trackKey: string;
        readonly completedThrough: number;
    }

    /**
     * A delivery that completed. `position` is absent only for a delivery on no ordering track: a forward, or a message
     * on no track.
     */
    export interface Completed {
        readonly kind: 'completed';
        readonly position: Position | undefined;
    }

    /** What a delivery answers its claim: completed, or `retry`, which hands the work back. */
    export type Completion = Completed | 'retry';

    /**
     * Whether a completed message was handed to the application, which its owner row states to a later copy; one its
     * plan refused names why, and the carrier it came on, for the notice a session stores (`toALInboundUndelivered`).
     */
    export type Outcome = 'delivered' | 'undelivered' | Refused;

    export interface Refused {
        readonly refused: ALMessageDropReasonCode;
        readonly carrier: ALDeliveryCarrier;
    }

    /**
     * A delivery's readiness on its track: `ready` names the `completedThrough` it was decided at, which its completion
     * may follow (`computeALInboundDeliveryCompletion`); `unfinished` names a session's predecessor whose delivery ended
     * for good, which the delivery tells in its place (`tellUnfinished`) before it goes on.
     */
    export type TrackReadiness =
        | { readonly kind: 'ready'; readonly readyThrough: number; }
        | { readonly kind: 'waiting'; }
        | ALInboundUnfinishedPredecessor
        | { readonly kind: 'completed'; readonly completedThrough: number; }
        | { readonly kind: 'resync-required'; readonly completedThrough: number; };

    /** A message on no ordering track is ready at no progress. */
    export type Readiness = TrackReadiness | { readonly kind: 'ready'; readonly readyThrough: undefined; };

    export interface Dependencies extends
        Pick<
            ALInboundMessageRuntime.Dependencies,
            | 'admissionStore'
            | 'planIncomingMessage'
            | 'verifyPublicationProof'
            | 'clock'
            | 'effectPreparation'
            | 'readGapNackRelayHops'
            | 'onResyncRequired'
            | 'receiptProofs'
            | 'diagnostics'
            | 'orderingObserver'
        > {
        readonly signal: AbortSignal;
        /** Told of a notice a completion stored, so the session's look tells it. */
        readonly conversationLook: Pick<ALInboundConversationLook, 'noteNotice'>;
    }

    export interface ReleaseInput {
        readonly trackKey: string;
        readonly seq: number;
        readonly effectId: string;
    }

    /**
     * A release that completed its message without handing it to the application: the message it read, which its plan
     * dropped or keeps from local delivery, and the completion.
     */
    export interface Undelivered {
        readonly kind: 'undelivered';
        readonly msg: ALMessage;
        readonly disposition: Extract<ALInboundDispatchDisposition, 'plan-dropped' | 'local-disabled'>;
        readonly completion: Completion;
    }

    export type ReleaseResult = Completion | Undelivered | NonNullable<ALInboundBufferedRelease['localDelivery']>;
}

/** The answer of a completed delivery that is on no ordering track: a forward, or an unordered message. */
export const AL_INBOUND_COMPLETED_OFF_TRACK: ALInboundOrderedDelivery.Completed = {
    kind: 'completed',
    position: undefined
};

/**
 * The answer of a delivery that completed on `trackKey`, whose progress stands at `completedThrough`; off a track when
 * `trackKey` is undefined.
 */
export function toALInboundCompleted(
    trackKey: string | undefined,
    completedThrough: number
): ALInboundOrderedDelivery.Completed {
    return trackKey === undefined
        ? AL_INBOUND_COMPLETED_OFF_TRACK
        : { kind: 'completed', position: { trackKey, completedThrough } };
}

/** The outcome of a message its plan hands the application nothing of: refused, when the plan names why. */
export function toALInboundUndelivered(
    plan: ALMessageHandlingPlan,
    carrier: ALDeliveryCarrier
): Exclude<ALInboundOrderedDelivery.Outcome, 'delivered'> {
    return plan.dropReasonCode === undefined ? 'undelivered' : { refused: plan.dropReasonCode, carrier };
}

/**
 * Whether a release answered its claim with nothing left to do, rather than the delivery its caller dispatches or the
 * message it completed undelivered, whose decision its caller states.
 */
export function isALInboundCompletion(
    result: ALInboundOrderedDelivery.ReleaseResult
): result is ALInboundOrderedDelivery.Completion {
    return result === 'retry' || result.kind === 'completed';
}

/** Owns the retained ordering facts that authorize release, resynchronization, and completion. */
export class ALInboundOrderedDelivery {
    private readonly dependencies: ALInboundOrderedDelivery.Dependencies;

    constructor(dependencies: ALInboundOrderedDelivery.Dependencies) {
        this.dependencies = dependencies;
    }

    /**
     * A release whose write lost reads and decides again at once, rather than send the work back to wait out a retry
     * delay that can outlast its message: a completion, another release or an admission on the track committed, and
     * the next read sees it. Each attempt (`retryALInboundLostWrite`) reads the slot and the progress again.
     *
     * Hands the work back (`retry`) when every attempt's write lost, and when the plan asks for a retry or the
     * predecessor has not completed, which a second read would find the same. A shutdown signal aborted before the
     * write answers `retry` without writing; aborted by the time the write answers, `retry` whether it committed or
     * lost, and no further attempt is made. Nothing has been dispatched then: the caller dispatches only the delivery
     * a committed release answers. A release that finds its message already completed answers `completed` with the
     * position of the track's progress it read; one that completes a message its plan hands the application nothing
     * answers `undelivered`, naming that message and its plan's decision beside the completion.
     */
    async release(input: ALInboundOrderedDelivery.ReleaseInput): Promise<ALInboundOrderedDelivery.ReleaseResult> {
        const released = await retryALInboundLostWrite({
            attempt: () => this.releaseOnce(input),
            isLostWrite: (attempt) => attempt === 'conflict'
        });
        return released === 'conflict' ? 'retry' : released;
    }

    /** One fresh read of the slot and the track's progress, the decision, and the write when the release needs one. */
    private async releaseOnce(input: ALInboundOrderedDelivery.ReleaseInput): Promise<ALInboundReleaseAttempt> {
        const { trackKey, seq, effectId } = input;
        const read = await this.dependencies.admissionStore.readBufferedRelease({
            trackKey,
            seq,
            nowMs: this.dependencies.clock.nowMs()
        });
        if (!read) {
            return await this.confirmCompletion(trackKey, seq);
        }
        const plan = await this.planRelease(read, effectId);
        const readiness = await this.readTrackReadiness(trackKey, seq);
        if (shouldRetryALInboundDelivery(plan) || readiness.kind === 'waiting') {
            return 'retry';
        }
        if (readiness.kind === 'completed') {
            return toALInboundCompleted(trackKey, readiness.completedThrough);
        }
        if (readiness.kind === 'resync-required') {
            return await this.reject(read.snapshot.msg, readiness.completedThrough);
        }
        if (readiness.kind === 'unfinished') {
            return await this.tellUnfinished(readiness);
        }
        const disposition = resolveALInboundUndeliveredDisposition(plan);
        if (disposition) {
            return {
                kind: 'undelivered',
                msg: read.snapshot.msg,
                disposition,
                completion: await this.complete(
                    read.snapshot.msg,
                    toALInboundUndelivered(plan, toALDeliveryCarrier(read.source)),
                    readiness.readyThrough
                )
            };
        }
        return await this.writeRelease(read, plan);
    }

    /** The plan of a slot this work still owns, under its stored scope, before the message expired. */
    private async planRelease(read: ALInboundBufferedReleaseReadDto, effectId: string): Promise<ALMessageHandlingPlan> {
        if (read.snapshot.delivery?.effectId !== effectId) {
            throw new NonRetryableException('Inbound work no longer owns its buffered message');
        }
        if (!isAuthorizedStoredWsClientDelivery(read.snapshot.msg, read.source)) {
            throw new NonRetryableException('Stored WS client scope does not authorize buffered delivery');
        }
        await this.dependencies.verifyPublicationProof?.(read.snapshot.msg);
        const plan = this.dependencies.planIncomingMessage(
            read.snapshot.msg,
            read.source,
            computeALInboundBufferedReleasePlanningObservations(read)
        );
        const expiresAtMs = resolveALMessageExpireAtMs(read.snapshot.msg, plan.effective);
        if (expiresAtMs !== undefined && expiresAtMs <= this.dependencies.clock.nowMs()) {
            throw new NonRetryableException('Inbound buffered message expired before delivery');
        }
        return plan;
    }

    /** The release's signing and its one conditional write; the delivery it answers is dispatched only once it committed. */
    private async writeRelease(
        read: ALInboundBufferedReleaseReadDto,
        plan: ALMessageHandlingPlan
    ): Promise<ALInboundReleaseAttempt> {
        const facts = readALInboundEffectFacts(
            read.nowMs,
            this.dependencies.effectPreparation,
            () => this.dependencies.readGapNackRelayHops(read.snapshot.msg, [])
        );
        const computed = computeALInboundBufferedRelease({ read, plan, facts });
        const delivery = computed.localDelivery;
        // Every inbound planner drops a copy its supersedence observation names superseded, so a plan the check above
        // let through always delivers.
        if (delivery === undefined) {
            throw new TypeError('Inbound planner delivered a superseded copy');
        }
        const validated = validateALInboundCommitBundle(computed, read.namespace, 'witnessed');
        if (validated.left) {
            throw new NonRetryableException(validated.left.message);
        }
        const signed = await this.signReceiptControls(validated.right!, read.namespace, read.snapshot.msg);
        if (this.dependencies.signal.aborted) {
            return 'retry';
        }
        const status = await this.dependencies.admissionStore.commitBundle(signed);
        if (this.dependencies.signal.aborted) {
            return 'retry';
        }
        return status === 'conflict' ? 'conflict' : delivery;
    }

    async readiness(msg: ALMessage): Promise<ALInboundOrderedDelivery.Readiness> {
        const seq = msg.ordering?.seq;
        const trackKey = toALOrderingTrackKey(msg);
        if (seq === undefined || trackKey === undefined) {
            return { kind: 'ready', readyThrough: undefined };
        }
        return await this.readTrackReadiness(trackKey, seq);
    }

    private async readTrackReadiness(trackKey: string, seq: number): Promise<ALInboundOrderedDelivery.TrackReadiness> {
        const read = await this.dependencies.admissionStore.readOrderedDelivery(
            trackKey,
            seq,
            this.dependencies.orderingObserver
        );
        return computeALInboundPredecessorReadiness({
            orderedDelivery: read,
            seq
        });
    }

    async reject(msg: ALMessage, completedThrough: number): Promise<'retry'> {
        const trackKey = toALOrderingTrackKey(msg);
        const seq = msg.ordering?.seq;
        if (trackKey === undefined || seq === undefined) {
            throw new NonRetryableException('Inbound message cannot be delivered');
        }
        const read = await this.dependencies.admissionStore.readBufferedRelease({
            trackKey,
            seq,
            nowMs: this.dependencies.clock.nowMs()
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
        if (await this.commitResyncRequired(msg, read, ordering) === 'conflict') {
            return 'retry';
        }
        this.recordResyncRequired(msg, read, {
            ...ordering,
            lastContiguousSeq: completedThrough,
            expectedSeq: completedThrough + 1
        });
        throw new NonRetryableException('Inbound ordered delivery requires resynchronization');
    }

    /** Commits the resynchronization NACK; a disposed owner commits nothing and reads as a conflict. */
    private async commitResyncRequired(
        msg: ALMessage,
        read: ALInboundBufferedReleaseReadDto,
        ordering: ALOrderingObservation
    ): Promise<'committed' | 'conflict'> {
        const computed = prepareALInboundCommitBundle({
            read,
            facts: readALInboundEffectFacts(
                read.nowMs,
                this.dependencies.effectPreparation,
                () => this.dependencies.readGapNackRelayHops(msg, [])
            ),
            mutations: [],
            effects: [toResyncRequiredNackEffect(msg, read, ordering)]
        });
        const validated = validateALInboundCommitBundle(computed, read.namespace, 'witnessed');
        if (validated.left) {
            throw new NonRetryableException(validated.left.message);
        }
        const signed = await this.signReceiptControls(validated.right!, read.namespace, msg);
        if (
            this.dependencies.signal.aborted ||
            await this.dependencies.admissionStore.commitBundle(signed) === 'conflict'
        ) {
            return 'conflict';
        }
        return 'committed';
    }

    private async signReceiptControls(
        bundle: ALInboundCommitBundle,
        namespace: string,
        msg: ALMessage
    ): Promise<ALInboundCommitBundle> {
        return await signALInboundReceiptControls({
            bundle,
            namespace,
            receiptProofs: this.dependencies.receiptProofs,
            signFailure: resolveALInboundSignFailurePolicy(msg),
            diagnostics: this.dependencies.diagnostics
        });
    }

    /** After the NACK commits, so the owner is told of a resynchronization the sender is already told of. */
    private recordResyncRequired(
        msg: ALMessage,
        read: ALInboundBufferedReleaseReadDto,
        observation: ALOrderingObservation
    ): void {
        const cursor = toALInboundResyncCursor({ msg, observation, carrier: toALDeliveryCarrier(read.source) });
        if (cursor !== undefined) {
            this.dependencies.onResyncRequired?.({ msg, cursor });
        }
    }

    /**
     * A completion runs after the application was handed the message, so a write that lost reads and decides again
     * (`retryALInboundLostWrite`) rather than send the work back to be dispatched again.
     *
     * Hands the work back (`retry`) when every attempt's write lost or the shutdown signal aborted it; after a dispatch,
     * the application is then handed the message again. It also hands the work back when the delivery may not follow the
     * progress (`computeALInboundDeliveryCompletion`): the predecessor its slot records has not completed, and the
     * progress is not the one `readyThrough`, its readiness before the dispatch, found it ready at. A dispatch follows a
     * readiness read, so after one the completion is placed at least where that read decided. An attempt ends in a
     * `NonRetryableException` when the slot holds another message, when the progress row is gone, or when the slot is
     * gone and the position has not moved past the message.
     *
     * Answers `completed` with the track's position: the one its write committed, or the one it read when it found the
     * message already completed. A message on no ordering track completes with no position. An `undelivered` completion
     * marks the message's owner row in the same write, so a later copy is not answered delivered. A session's refused
     * copy stores its notice in the same write and leaves the progress to the notice's telling, which moves it there.
     */
    async complete(
        msg: ALMessage,
        outcome: ALInboundOrderedDelivery.Outcome,
        readyThrough: number
    ): Promise<ALInboundOrderedDelivery.Completion> {
        const trackKey = toALOrderingTrackKey(msg);
        const seq = msg.ordering?.seq;
        if (trackKey === undefined || seq === undefined) {
            return AL_INBOUND_COMPLETED_OFF_TRACK;
        }
        const completed = await retryALInboundLostWrite({
            attempt: () => this.completeOnce(msg, outcome, { trackKey, seq, readyThrough }),
            isLostWrite: (attempt) => attempt === 'conflict'
        });
        return completed === 'conflict' ? 'retry' : completed;
    }

    /** One fresh read of the slot and the progress, its decision, and its write. */
    private async completeOnce(
        msg: ALMessage,
        outcome: ALInboundOrderedDelivery.Outcome,
        position: Readonly<{ trackKey: string; seq: number; readyThrough: number; }>
    ): Promise<ALInboundCompletionAttempt> {
        const { trackKey, seq, readyThrough } = position;
        const read = await this.dependencies.admissionStore.readBufferedRelease({
            trackKey,
            seq,
            nowMs: this.dependencies.clock.nowMs()
        });
        if (!read) {
            return await this.confirmCompletion(trackKey, seq);
        }
        if (read.snapshot.msg.id.msgId !== msg.id.msgId || read.snapshot.msg.id.senderId !== msg.id.senderId) {
            throw new NonRetryableException('Inbound delivery no longer owns its buffered message');
        }
        const progress = read.observations.deliveryProgress?.value;
        if (progress === undefined) {
            throw new NonRetryableException('Inbound ordered delivery lost its retained progress');
        }
        if (seq <= progress.completedThrough) {
            return toALInboundCompleted(trackKey, progress.completedThrough);
        }
        const completes = computeALInboundDeliveryCompletion({
            completedThrough: progress.completedThrough,
            seq,
            observation: read.snapshot.plan.orderingRuntime,
            completesThrough: read.snapshot.completesThrough,
            readyThrough
        });
        if (completes === undefined || this.dependencies.signal.aborted) {
            return 'retry';
        }
        const dropped = this.toRefused(msg, seq, outcome);
        const status = await this.dependencies.admissionStore.commitDeliveryCompletion({
            trackKey,
            seq,
            observedSlot: read.snapshot,
            observedProgress: progress,
            undeliveredOwner: outcome === 'delivered'
                ? null
                : toALInboundUndeliveredOwnerMutation(read, read.snapshot.msg, read.snapshot.plan.effective),
            readyThrough,
            dropped
        });
        if (status === 'conflict') {
            return 'conflict';
        }
        this.noteNotices(trackKey, dropped);
        return toALInboundCompleted(trackKey, completes);
    }

    /**
     * Tells a session's predecessor whose delivery ended for good in its place: the completion that deletes its slot
     * stores its notice, `delivery-unfinished`, as a refusal's does (`computeALInboundDeliveryCompletionMutations`). The
     * row's status alone decides it, read by the delivery after it, so a tab that died in the last attempt's handler is
     * told of as one whose handler threw. Hands the work back (`retry`): the delivery goes on once the notice is told.
     * A slot that names another row or none now was told or moved on meanwhile; the next read decides again.
     */
    async tellUnfinished(predecessor: ALInboundUnfinishedPredecessor): Promise<'retry'> {
        await retryALInboundLostWrite({
            attempt: () => this.tellUnfinishedOnce(predecessor),
            isLostWrite: (attempt) => attempt === 'conflict'
        });
        return 'retry';
    }

    private async tellUnfinishedOnce(predecessor: ALInboundUnfinishedPredecessor): Promise<'conflict' | 'retry'> {
        const { trackKey } = predecessor;
        const read = await this.dependencies.admissionStore.readBufferedRelease({
            trackKey,
            seq: predecessor.seq,
            nowMs: this.dependencies.clock.nowMs()
        });
        const progress = read?.observations.deliveryProgress?.value;
        if (
            read === undefined || progress === undefined || read.snapshot.delivery?.effectId !== predecessor.effectId ||
            this.dependencies.signal.aborted
        ) {
            return 'retry';
        }
        const { msg } = read.snapshot;
        const dropped: ALInboundDeliveryCompletion['dropped'] = {
            dropped: [{ seq: predecessor.seq, message: { senderId: msg.id.senderId, msgId: msg.id.msgId } }],
            reason: 'delivery-unfinished',
            carrier: toALDeliveryCarrier(read.source)
        };
        const status = await this.dependencies.admissionStore.commitDeliveryCompletion({
            trackKey,
            seq: predecessor.seq,
            observedSlot: read.snapshot,
            observedProgress: progress,
            undeliveredOwner: null,
            readyThrough: progress.completedThrough,
            dropped
        });
        if (status === 'conflict') {
            return 'conflict';
        }
        this.noteNotices(trackKey, dropped);
        return 'retry';
    }

    private noteNotices(trackKey: string, dropped: ALInboundDeliveryCompletion['dropped']): void {
        for (const { message } of dropped?.dropped ?? []) {
            this.dependencies.conversationLook.noteNotice(trackKey, message);
        }
    }

    /**
     * A session's copy its plan refused, which the completion stores as a notice: told in its place by the lane that
     * tells notices, once, though the completion's write is lost and tried again.
     */
    private toRefused(msg: ALMessage, seq: number, outcome: ALInboundOrderedDelivery.Outcome): ALSessionDropped | null {
        if (typeof outcome === 'string' || this.dependencies.orderingObserver !== 'addressed') {
            return null;
        }
        return {
            dropped: [{ seq, message: { senderId: msg.id.senderId, msgId: msg.id.msgId } }],
            reason: toALInboundDroppedSkipReason(outcome.refused),
            carrier: outcome.carrier
        };
    }

    private async confirmCompletion(trackKey: string, seq: number): Promise<ALInboundOrderedDelivery.Completed> {
        const progress = await this.dependencies.admissionStore.readOrderedDelivery(
            trackKey,
            seq,
            this.dependencies.orderingObserver
        );
        if (seq <= progress.completedThrough) {
            return toALInboundCompleted(trackKey, progress.completedThrough);
        }
        throw new NonRetryableException('Inbound buffered message is missing without durable completion evidence');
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
