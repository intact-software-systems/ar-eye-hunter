import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { decodeALMessageValue, type ALMessageRejection } from '../../al-contracts/al-message-persistence-validation.ts';
import type { ALMessageHandlingPlan } from '../../al-contracts/al-policy.ts';
import { toALOriginUnstatedMessage } from '../../al-contracts/al-runtime.ts';
import { resolveALMessageExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { NOT_COMPLETED_RETRYABLE_STATUSES, type ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import { Either } from '../../resilience/Either.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import type { ALWorkQueuePort } from '../work/al-work-queue-port.ts';
import { isALInboundDeliveryPassing } from './admission/al-inbound-delivery-progress.ts';
import { computeALInboundAdmission } from './admission/compute-al-inbound-admission.ts';
import { recordALInboundOrderingPosition } from './admission/record-al-inbound-ordering-position.ts';
import {
    recordALInboundOrderingSkips,
    toALInboundOrderingSkips
} from './admission/record-al-inbound-ordering-skips.ts';
import { retryALInboundLostWrite } from './admission/retry-al-inbound-lost-write.ts';
import { validateALInboundCommitBundle } from './admission/validate-al-inbound-commit-bundle.ts';
import type { ALInboundAdmissionRead, ALInboundCommitBundle, ALInboundPlanner } from './al-inbound-admission-store.ts';
import { toALInboundMessageWithDeadline } from './al-inbound-message-deadline.ts';
import type { ALInboundMessageRuntime } from './al-inbound-message-runtime.ts';
import { toALInboundPendingAdmissionId, type ALInboundPendingAdmission } from './al-inbound-pending-admission.ts';
import { computeALInboundPlanningObservations, type ALInboundDuplicateCause } from './al-inbound-planner-snapshot.ts';
import { toALInboundResyncCursor } from './al-inbound-resync-required.ts';
import { isAuthorizedStoredWsClientDelivery, toALDeliveryCarrier } from './al-inbound-source-validation.ts';
import { computeALInboundWorkEntry, decodeALInboundWorkEntry, toALInboundWorkKey } from './al-inbound-work-entry.ts';
import { toALInboundGapRenewalsDueAt } from './gap-renewal/compute-al-inbound-gap-renewal.ts';
import { toALInboundFirstAdmission } from './lane/al-inbound-live-id-marker.ts';
import { readALInboundEffectFacts, type ALInboundEffectFacts } from './prepare-al-inbound-commit-bundle.ts';
import { readALInboundMessageAuthorization, toALInboundReceiver } from './read-al-inbound-message-authorization.ts';
import { resolveALInboundSignFailurePolicy } from './receipt-proof/is-al-inbound-recipient-receipt.ts';
import { signALInboundReceiptControls } from './receipt-proof/sign-al-inbound-receipt-controls.ts';

/** A replay past its deadline wrote nothing, so it has no work to announce. */
const REPLAY_EXPIRED: ALInboundMessageAdmission.ReplayResult = {
    outcome: 'completed',
    wroteWork: false,
    admission: Either.ofRight({ kind: 'not-admitted', reason: 'expired' })
};

/** The verdict of a replay whose current authority refuses the message: the drop an ingress would state. */
const REPLAY_UNAUTHORIZED_ADMISSION: Either<ALMessageRejection, ALInboundMessageRuntime.Admission> = Either.ofRight({
    kind: 'not-admitted',
    reason: 'unauthorized'
});

/** A stored WS client scope its current authority no longer covers ends the row, and nothing is written. */
const REPLAY_STORED_SCOPE_REFUSED: ALInboundMessageAdmission.ReplayResult = {
    outcome: { kind: 'non-retryable', reason: 'Stored WS client scope does not authorize delivery' },
    wroteWork: false,
    admission: REPLAY_UNAUTHORIZED_ADMISSION
};

/** A replay whose every attempt lost its write is retained still, so it states pending again. */
const REPLAY_LOST_EVERY_WRITE: ALInboundMessageAdmission.ReplayResult = {
    outcome: 'retry',
    wroteWork: false,
    admission: Either.ofRight({ kind: 'pending-admission' })
};

/** One replay attempt's answer: `conflict` when its write lost, so the next attempt asks its authority and reads again. */
type ALInboundReplayAttempt = ALInboundMessageAdmission.ReplayResult | 'conflict';

/** A message past its deadline, found before its write or by the write itself: nothing was written for it. */
const ATTEMPT_EXPIRED: ALInboundMessageAdmission.Attempt = {
    kind: 'completed',
    acceptance: { kind: 'not-admitted', reason: 'expired' },
    wroteWork: false
};

export namespace ALInboundMessageAdmission {
    export interface Dependencies extends
        Pick<
            ALInboundMessageRuntime.Dependencies,
            | 'admissionStore'
            | 'clock'
            | 'effectPreparation'
            | 'planIncomingMessage'
            | 'verifyPublicationProof'
            | 'forwardMessage'
            | 'forwardRetriedCopy'
            | 'canForwardMessage'
            | 'isRoomPeerPresent'
            | 'readGapNackRelayHops'
            | 'readPendingAdmissionAuthority'
            | 'readRelayedAckRejection'
            | 'readRelayedRepairRequestRejection'
            | 'onResyncRequired'
            | 'onOrderedAdmission'
            | 'onReplayAdmitted'
            | 'orderingObserver'
            | 'receiptProofs'
            | 'diagnostics'
            | 'parkLosses'
            | 'effectWorkerId'
        > {
        readonly workPort: ALWorkQueuePort;
        /** The factor the lane stretches every gap renewal interval by. */
        readonly gapRenewalStretch: number;
    }

    export type ReplayOutcome =
        | 'completed'
        | 'retry'
        | { readonly kind: 'not-ready'; readonly retryAfterMs: number; }
        | { readonly kind: 'non-retryable'; readonly reason: string; };

    export interface ReplayResult {
        readonly outcome: ReplayOutcome;
        /** The replay's own commit persisted work behind the page its batch read; nothing else announces it. */
        readonly wroteWork: boolean;
        /** The verdict this replay reached; `undefined` when it reached none: its authority asked for a retry, or shutdown. */
        readonly admission: Either<ALMessageRejection, ALInboundMessageRuntime.Admission> | undefined;
    }

    export type Attempt =
        | {
            readonly kind: 'completed';
            readonly acceptance: ALInboundMessageRuntime.Acceptance;
            /** The commit persisted work the inbound worker must claim; an idle worker stays idle without it. */
            readonly wroteWork: boolean;
        }
        /** Its write lost to another commit on a row it read: a fresh attempt reads the winner. */
        | { readonly kind: 'conflict'; readonly pending: ALInboundPendingAdmission; };
}

interface ALInboundAttemptPreparation {
    /** The arriving message with the deadline its pre-plan resolves. */
    readonly admitted: ALMessage;
    /** The one clock reading the read, the plan and the effect facts share. */
    readonly nowMs: number;
    readonly prePlan: ALMessageHandlingPlan;
    readonly facts: ALInboundEffectFacts;
}

interface ALInboundAttemptDecision {
    /** The message as it arrived, which the records after a commit name. */
    readonly msg: ALMessage;
    readonly source: ALInboundMessageRuntime.Source;
    readonly preparation: ALInboundAttemptPreparation;
    readonly read: ALInboundAdmissionRead;
    readonly plan: ALMessageHandlingPlan;
    readonly deadline: number;
    readonly duplicateCause: ALInboundDuplicateCause | undefined;
}

interface ALInboundAttemptRouting {
    /** The plan does not drop the message, a forwarder is composed, and the carrier may forward the message now. */
    readonly canForward: boolean;
    /** No parent is recorded, or the recorded parent is still in the room. */
    readonly recordedParentPresent: boolean;
    /** A forwarder of retried copies is composed, so a retried copy goes to the pre-plan's next hops. */
    readonly forwardsRetriedCopy: boolean;
}

/** One conditional admission per `attempt`; its owner looks again after a lost write, and QueueBox replays the rest. */
export class ALInboundMessageAdmission {
    private readonly dependencies: ALInboundMessageAdmission.Dependencies;
    private readonly shutdown = new AbortController();

    constructor(dependencies: ALInboundMessageAdmission.Dependencies) {
        this.dependencies = dependencies;
    }

    dispose(): void {
        this.shutdown.abort();
    }

    async attempt(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        planner: ALInboundPlanner
    ): Promise<Either<ALMessageRejection, ALInboundMessageAdmission.Attempt>> {
        const prepared = await this.prepareAttempt(msg, source, planner);
        if (prepared.left) {
            return Either.ofLeft(prepared.left);
        }
        const preparation = prepared.right!;
        const { admitted, nowMs, prePlan } = preparation;
        const read = await this.dependencies.admissionStore.readIncomingMessage({
            msg: admitted,
            source,
            nowMs,
            prePlan,
            selfPeerId: this.dependencies.effectPreparation.selfPeerId,
            orderingObserver: this.dependencies.orderingObserver
        });
        if (this.shutdown.signal.aborted) {
            return Either.ofRight({ kind: 'completed', acceptance: { kind: 'disposed' }, wroteWork: false });
        }
        const observations = computeALInboundPlanningObservations(read);
        const plan = planner(admitted, source, observations);
        const deadline = resolveALMessageExpireAtMs(admitted, plan.effective) ??
            nowMs + read.retention.durableEffectTtlMs;
        if (deadline <= this.dependencies.clock.nowMs()) {
            return Either.ofRight(ATTEMPT_EXPIRED);
        }
        return await this.writeAttempt({
            msg,
            source,
            preparation,
            read,
            plan,
            deadline,
            duplicateCause: observations.duplicateCause
        });
    }

    /** What an attempt holds before its store read: the message with its deadline, decoded, and its effect facts. */
    private async prepareAttempt(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        planner: ALInboundPlanner
    ): Promise<Either<ALMessageRejection, ALInboundAttemptPreparation>> {
        await this.dependencies.verifyPublicationProof?.(msg);
        const nowMs = this.dependencies.clock.nowMs();
        const prePlan = planner(msg, source, { nowMs, copy: 'arriving' });
        const initialDeadline = resolveALMessageExpireAtMs(msg, prePlan.effective);
        const admitted = initialDeadline === undefined ? msg : toALInboundMessageWithDeadline(msg, initialDeadline);
        const decoded = decodeALMessageValue(admitted);
        if (decoded.left) {
            return Either.ofLeft(decoded.left);
        }
        await this.dependencies.verifyPublicationProof?.(admitted);
        const facts = readALInboundEffectFacts(
            nowMs,
            this.dependencies.effectPreparation,
            () => this.dependencies.readGapNackRelayHops(admitted, [])
        );
        return Either.ofRight({ admitted, nowMs, prePlan, facts });
    }

    /** Where the decision's message may go, read now from the in-memory lookups the runtime was composed with. */
    private getAttemptRouting(decision: ALInboundAttemptDecision): ALInboundAttemptRouting {
        const { preparation: { admitted }, read, plan } = decision;
        return {
            canForward: !plan.dropReason && this.dependencies.forwardMessage !== undefined &&
                (this.dependencies.canForwardMessage?.(admitted) ?? true),
            recordedParentPresent: read.pendingAck === undefined ||
                (this.dependencies.isRoomPeerPresent?.(admitted, read.pendingAck.toPeerId) ?? true),
            forwardsRetriedCopy: this.dependencies.forwardRetriedCopy !== undefined
        };
    }

    /** The attempt's one conditional write; the records after it are made only once it committed. */
    private async writeAttempt(
        decision: ALInboundAttemptDecision
    ): Promise<Either<ALMessageRejection, ALInboundMessageAdmission.Attempt>> {
        const { msg, source, preparation, read, plan } = decision;
        const bundle = computeAttemptBundle(decision, this.getAttemptRouting(decision));
        const validated = validateALInboundCommitBundle(bundle, read.namespace);
        if (validated.left) {
            return Either.ofLeft(validated.left);
        }
        const signed = toALInboundGapRenewalsDueAt(
            await signALInboundReceiptControls({
                bundle: validated.right!,
                namespace: read.namespace,
                receiptProofs: this.dependencies.receiptProofs,
                signFailure: resolveALInboundSignFailurePolicy(preparation.admitted),
                diagnostics: this.dependencies.diagnostics
            }),
            preparation.nowMs,
            this.dependencies.gapRenewalStretch
        );
        const status = await this.dependencies.admissionStore.commitBundle(signed);
        if (status === 'expired') {
            return Either.ofRight(ATTEMPT_EXPIRED);
        }
        if (status === 'conflict') {
            return Either.ofRight({
                kind: 'conflict',
                pending: toPendingAdmission(preparation.admitted, decision.deadline, source)
            });
        }
        const acceptance = toAdmissionAcceptance(plan, decision.duplicateCause);
        this.recordResyncRequired(msg, source, plan);
        this.recordOrderingPosition(msg, source, plan);
        // Before the skips the admission states, so a session can name the track they name by key alone (D1109).
        if (acceptance.kind === 'admitted' && msg.ordering !== undefined) {
            this.dependencies.onOrderedAdmission?.(msg);
        }
        this.recordPassedHeldCopies(signed, read, source);
        return Either.ofRight({ kind: 'completed', acceptance, wroteWork: signed.durableEffects.length > 0 });
    }

    /** After the commit, so the owner is told of a resynchronization the store has already NACKed. */
    private recordResyncRequired(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        plan: ALMessageHandlingPlan
    ): void {
        const cursor = toALInboundResyncCursor({
            msg,
            observation: plan.orderingRuntime,
            carrier: toALDeliveryCarrier(source)
        });
        if (cursor !== undefined) {
            this.dependencies.onResyncRequired?.({ msg, cursor });
        }
    }

    /** After the commit, so the position it states is the one the store holds. */
    private recordOrderingPosition(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        plan: ALMessageHandlingPlan
    ): void {
        recordALInboundOrderingPosition(this.dependencies.diagnostics, {
            workerId: this.dependencies.effectWorkerId,
            msg,
            carrier: toALDeliveryCarrier(source),
            plan
        });
    }

    /**
     * After the commit, at a session: each held copy the admission deleted because this newer message of its
     * supersedence key replaced it, and each held copy that expired below the run this copy releases, is a sequence the
     * track passes (D1109). The WS server states none.
     */
    private recordPassedHeldCopies(
        bundle: ALInboundCommitBundle,
        read: ALInboundAdmissionRead,
        source: ALInboundMessageRuntime.Source
    ): void {
        if (this.dependencies.orderingObserver === 'every-track') {
            return;
        }
        const deleted = bundle.mutations.flatMap((mutation) => mutation.kind === 'delete-buffered' ? [mutation] : []);
        recordALInboundOrderingSkips(this.dependencies.diagnostics, {
            workerId: this.dependencies.effectWorkerId,
            carrier: toALDeliveryCarrier(source),
            skips: [
                ...deleted.flatMap((mutation) =>
                    toALInboundOrderingSkips(mutation.trackKey, [mutation.seq], 'held-message-replaced')
                ),
                ...toExpiredReleasedCopies(bundle, read).flatMap((release) =>
                    toALInboundOrderingSkips(release.trackKey, [release.seq], 'held-message-expired')
                )
            ]
        });
    }

    /** A message its ingress authority cannot judge yet, kept to the deadline its admission would carry. */
    async retainIncomingMessage(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        planner: ALInboundPlanner
    ): Promise<ALInboundMessageRuntime.Acceptance> {
        await this.dependencies.verifyPublicationProof?.(msg);
        const nowMs = this.dependencies.clock.nowMs();
        const plan = planner(msg, source, { nowMs, copy: 'arriving' });
        const deadline = resolveALMessageExpireAtMs(msg, plan.effective) ??
            nowMs + this.dependencies.admissionStore.retention.durableEffectTtlMs;
        return await this.retainPending({
            kind: 'admit-message',
            msg: toALInboundMessageWithDeadline(msg, deadline),
            source
        });
    }

    async retainPending(pending: ALInboundPendingAdmission): Promise<ALInboundMessageRuntime.Acceptance> {
        const { admissionStore, clock } = this.dependencies;
        const deadline = pending.msg.constraints.expiresAtMs;
        if (deadline <= clock.nowMs()) {
            return { kind: 'not-admitted', reason: 'expired' };
        }
        const work = computeALInboundWorkEntry({
            namespace: admissionStore.namespace,
            effectId: toALInboundPendingAdmissionId(pending.msg),
            payload: pending,
            observedAtMs: clock.nowMs(),
            expireAtTimestamp: deadline,
            carrier: toALDeliveryCarrier(pending.source),
            signsForRecipient: false
        });
        decodeALInboundWorkEntry(work.entry, admissionStore.namespace);
        let observed: ResourceEntry;
        try {
            observed = await this.dependencies.workPort.retainIfAbsent(work.entry);
        }
        catch (error) {
            this.dependencies.parkLosses?.recordLostPark();
            throw error;
        }
        const stored = decodeALInboundWorkEntry(observed, admissionStore.namespace);
        // One message retained by an earlier arrival, over either carrier, is this same pending admission:
        // the row keeps that first arrival's source, and only a different message or deadline is corrupt. The
        // origin's word to the WS server is no part of the message: its WS leg states it again at each send.
        if (
            stored.payload.kind !== 'admit-message' ||
            !jsonEquals(toALOriginUnstatedMessage(stored.payload.msg), toALOriginUnstatedMessage(pending.msg)) ||
            stored.expireAtTimestamp !== deadline
        ) {
            throw new ALAdmissionCorruptionError(
                JSON.stringify(observed.key),
                new TypeError('Pending inbound admission differs from its immutable message')
            );
        }
        if (deadline <= clock.nowMs()) {
            return { kind: 'not-admitted', reason: 'expired' };
        }
        return NOT_COMPLETED_RETRYABLE_STATUSES.has(observed.status)
            ? { kind: 'pending-admission' }
            : { kind: 'not-admitted', reason: 'pending admission has terminated' };
    }

    /**
     * Replays a retained admission, and replays it again at once while its write is lost (`retryALInboundLostWrite`).
     * A replay runs later than the arrival it replays, so each attempt asks its authority again and checks the
     * deadline, the stored scope and the message's authorization again. A shutdown an attempt sees once it has read
     * the store ends the attempts and answers `retry` with no verdict; a replay whose every write lost is retained still.
     */
    async replay(pending: ALInboundPendingAdmission): Promise<ALInboundMessageAdmission.ReplayResult> {
        const replayed = await retryALInboundLostWrite<ALInboundReplayAttempt>({
            attempt: () => this.replayOnce(pending),
            isLostWrite: (answer) => answer === 'conflict'
        });
        return replayed === 'conflict' ? REPLAY_LOST_EVERY_WRITE : replayed;
    }

    private async replayOnce(pending: ALInboundPendingAdmission): Promise<ALInboundReplayAttempt> {
        const authority = await this.dependencies.readPendingAdmissionAuthority?.(pending.msg, pending.source) ??
            { kind: 'authorized', source: pending.source };
        if (pending.msg.constraints.expiresAtMs <= this.dependencies.clock.nowMs()) {
            return REPLAY_EXPIRED;
        }
        if (authority.kind !== 'authorized') {
            return toAuthorityReplay(authority);
        }
        if (!isAuthorizedStoredWsClientDelivery(pending.msg, authority.source)) {
            return REPLAY_STORED_SCOPE_REFUSED;
        }
        return await this.replayAuthorized(pending.msg, authority, pending.source);
    }

    /**
     * One fresh attempt under the source its current authority answered with: `conflict` when its write lost and the
     * admission is not shut down, and an admission is handed to its owner.
     */
    private async replayAuthorized(
        msg: ALMessage,
        authority: Extract<ALInboundMessageRuntime.PendingAuthority, { kind: 'authorized'; }>,
        pendingSource: ALInboundMessageRuntime.Source
    ): Promise<ALInboundReplayAttempt> {
        const { source } = authority;
        const authorization = await readALInboundMessageAuthorization(
            msg,
            source,
            toALInboundReceiver(
                this.dependencies.effectPreparation.selfPeerId,
                this.dependencies.readRelayedAckRejection,
                this.dependencies.readRelayedRepairRequestRejection
            )
        );
        if (authorization.left) {
            return toRejectedReplay(authorization.left);
        }
        const result = await this.attempt(msg, source, this.dependencies.planIncomingMessage);
        if (result.left) {
            return toRejectedReplay(result.left);
        }
        const attempt = result.right!;
        if (attempt.kind === 'conflict' && !this.shutdown.signal.aborted) {
            return 'conflict';
        }
        if (attempt.kind === 'completed' && attempt.acceptance.kind === 'admitted' && !this.shutdown.signal.aborted) {
            await this.dependencies.onReplayAdmitted?.({
                msg,
                source,
                pendingSource,
                snapshotVersion: authority.snapshotVersion
            });
        }
        return toAttemptReplay(attempt, this.shutdown.signal.aborted);
    }
}

/** An authority that asks for a retry reached no verdict; one that refuses the message drops it unauthorized. */
function toAuthorityReplay(
    authority: Exclude<ALInboundMessageRuntime.PendingAuthority, { kind: 'authorized'; }>
): ALInboundMessageAdmission.ReplayResult {
    return authority.kind === 'retry'
        ? {
            outcome: { kind: 'not-ready', retryAfterMs: authority.retryAfterMs },
            wroteWork: false,
            admission: undefined
        }
        : { outcome: 'completed', wroteWork: false, admission: REPLAY_UNAUTHORIZED_ADMISSION };
}

/** A rejection ends the retained row; it is stated by its own code, as an ingress states it. */
function toRejectedReplay(rejection: ALMessageRejection): ALInboundMessageAdmission.ReplayResult {
    return {
        outcome: { kind: 'non-retryable', reason: rejection.message },
        wroteWork: false,
        admission: Either.ofLeft(rejection)
    };
}

/** Under shutdown, a lost write included, a replay reached no verdict. */
function toAttemptReplay(
    attempt: ALInboundMessageAdmission.Attempt,
    shutDown: boolean
): ALInboundMessageAdmission.ReplayResult {
    return {
        outcome: attempt.kind !== 'completed' || shutDown ? 'retry' : 'completed',
        wroteWork: attempt.kind === 'completed' && attempt.wroteWork,
        admission: shutDown
            ? undefined
            : Either.ofRight(attempt.kind === 'completed' ? attempt.acceptance : { kind: 'pending-admission' })
    };
}

/** The bundle the decision computes under its routing. */
function computeAttemptBundle(
    decision: ALInboundAttemptDecision,
    routing: ALInboundAttemptRouting
): ALInboundCommitBundle {
    const { preparation, read, plan } = decision;
    return computeALInboundAdmission({
        read,
        plan,
        canForward: routing.canForward,
        recordedParentPresent: routing.recordedParentPresent,
        retriedCopyNextHopPeerIds: routing.forwardsRetriedCopy ? preparation.prePlan.forwarding.nextHopPeerIds : [],
        facts: preparation.facts
    });
}

/**
 * The releases the commit writes for a held copy that expired before it, whose sequence a slot the commit rewrites now
 * waits past: the admission states their skip, and the release that finds a slot waiting past its gone one states none.
 */
function toExpiredReleasedCopies(
    bundle: ALInboundCommitBundle,
    read: ALInboundAdmissionRead
): readonly Readonly<{ trackKey: string; seq: number; }>[] {
    const rewritten = bundle.mutations.flatMap((mutation) =>
        mutation.kind === 'set-buffered' ? [mutation.snapshot] : []
    );
    return bundle.durableEffects.flatMap(({ payload }) =>
        payload.kind === 'release-buffered' &&
            !read.bufferedSnapshots.some((slot) => slot.trackKey === payload.trackKey && slot.seq === payload.seq) &&
            rewritten.some((slot) =>
                slot.trackKey === payload.trackKey && isALInboundDeliveryPassing(slot, payload.seq)
            )
            ? [{ trackKey: payload.trackKey, seq: payload.seq }]
            : []
    );
}

/** The admission retained to run again after its commit conflicted. */
function toPendingAdmission(
    msg: ALMessage,
    deadline: number,
    source: ALInboundMessageRuntime.Source
): ALInboundPendingAdmission {
    return { kind: 'admit-message', msg: toALInboundMessageWithDeadline(msg, deadline), source };
}

function toAdmissionAcceptance(
    plan: ALMessageHandlingPlan,
    duplicateCause: ALInboundDuplicateCause | undefined
): ALInboundMessageRuntime.Acceptance {
    if (plan.orderingRuntime.status === 'resync-required') {
        return { kind: 'resync-required' };
    }
    if (plan.dropReasonCode === 'duplicate') {
        if (duplicateCause === undefined) {
            throw new TypeError('An arrival planned as a duplicate names no duplicate cause');
        }
        return { kind: 'duplicate', cause: duplicateCause };
    }
    if (!plan.dropReason) {
        return { kind: 'admitted' };
    }
    return {
        kind: 'not-admitted',
        reason: plan.dropReason,
        ...(plan.dropReasonCode === undefined ? {} : { dropReasonCode: plan.dropReasonCode })
    };
}
