import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import { toALOriginUnstatedMessage } from '../../al-contracts/al-runtime.ts';
import { NonRetryableException } from '../../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import type { ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY, retryAfterAttempt } from '../../queuebox/ResourceInboxRetryPolicy.ts';
import { toError } from '../../resilience/to-error.ts';
import type { ALDeliveryAdmissionVerdict } from '../delivery/al-delivery-lifecycle.ts';
import { isALWorkClaimLost } from '../work/al-work-claim-leases.ts';
import type { ALWorkAttemptResult } from '../work/al-work-loop.ts';
import type { ALWorkClaim, ALWorkOutcome } from '../work/al-work-queue-port.ts';
import type {
    ALOutboundAdmissionStore,
    ALOutboundDurableEffect,
    ALOutboundEffectSnapshot
} from './admission/al-outbound-admission-store.ts';
import {
    toALOutboundCapturedLane,
    type ALOutboundCapturedPolicy
} from './admission/al-outbound-admission-validation.ts';
import type { ALOutboundDispatchAdmission } from './al-outbound-dispatch-admission.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime,
    ALOutboundSettledSendResult,
    ALOutboundSettlementEmitter,
    ALOutboundSettlementFact
} from './al-outbound-message-runtime.ts';
import type { ALOutboundPendingAdmission } from './al-outbound-pending-admission.ts';
import type { ALOutboundReceiptWorkEvidence } from './lane/al-outbound-receipt-observation.ts';
import { writeALOutboundRelayForwardDiagnostic } from './lane/write-al-outbound-relay-forward-diagnostic.ts';
import { isALOutboundRelayForwardRow } from './relay-forward/is-al-outbound-relay-forward-row.ts';
import { toALOutboundSupersededAttemptSettlement } from './supersedence/to-al-outbound-superseded-attempt-settlement.ts';
import { isALOutboundReceiptComplete } from './transition-al-outbound-pending-ack.ts';

export namespace ALOutboundMessageEffects {
    export interface Dependencies<TPrepared> {
        readonly runtime: ALOutboundMessageRuntime.Dependencies<TPrepared>;
        /** The store of the lane these effects run for, which is not always the owner's durable pair. */
        readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
        readonly dispatchAdmission: ALOutboundDispatchAdmission<TPrepared>;
        /** Aborts with the runtime, so an aborted signal is exactly a disposed runtime. */
        readonly sendSignal: AbortSignal;
        readonly settlements: ALOutboundSettlementEmitter;
        /** The claim's row as last renewed, or as first claimed once it is not held (`ALWorkLoop.readClaimEntry`). */
        readonly readClaimedRow: (claim: ALWorkClaim) => Promise<ResourceEntry>;
    }

    /** One claimed attempt on one prepared copy, with the identity its settlements carry. */
    export interface PreparedSend<TPrepared> {
        readonly attemptId: string;
        readonly payload: Extract<ALOutboundDurableEffect<TPrepared>, { kind: 'send-prepared'; }>;
        readonly lifecycle: ALOutboundMessageRuntime.SendLifecycle;
        readonly attempts: number;
    }
}

/** Runs the message-shaped durable effects: pending admission and prepared sends. */
export class ALOutboundMessageEffects<TPrepared> {
    private readonly dependencies: ALOutboundMessageEffects.Dependencies<TPrepared>;

    constructor(dependencies: ALOutboundMessageEffects.Dependencies<TPrepared>) {
        this.dependencies = dependencies;
    }

    async admitPendingMessage(
        effect: ALOutboundEffectSnapshot<TPrepared>,
        claim: ALWorkClaim,
        evidence?: ALOutboundReceiptWorkEvidence
    ): Promise<ALWorkOutcome> {
        const pending = effect.payload;
        const msg = effect.canonicalMessage;
        if (pending.kind !== 'admit-message' || !msg) {
            throw new NonRetryableException('Pending work has no canonical admission');
        }
        evidence?.recordStage('pending-authority');
        const authority =
            await this.dependencies.runtime.readPendingAdmissionAuthority?.(msg, pending.preparedMessages) ??
                { status: 'authorized' };
        const nowMs = this.readNowMs();
        evidence?.recordAuthority(authority.status, nowMs);
        const skip = computeALOutboundRetainedAdmissionSkip({
            msgId: pending.message.msgId,
            traceId: msg.id.traceId,
            expiresAtMs: pending.message.expiresAtMs,
            nowMs,
            disposed: this.dependencies.sendSignal.aborted,
            authority
        });
        if (skip) {
            this.settleSkippedAdmission(skip, msg);
            return skip.outcome;
        }
        await this.commitPendingMessage({ effect, claim }, { msg, pending }, evidence);
        return { status: 'completed' };
    }

    private settleSkippedAdmission(skip: ALOutboundRetainedAdmissionSkip, msg: ALMessage): void {
        if (!skip.settlement) {
            return;
        }
        this.dependencies.settlements(skip.settlement);
        if (skip.outcome.status === 'completed') {
            this.writeRelayForwardEnd(msg, toALOutboundSkippedAdmissionVerdict(skip.settlement));
        }
    }

    private async commitPendingMessage(
        claimed: Readonly<{ effect: ALOutboundEffectSnapshot<TPrepared>; claim: ALWorkClaim; }>,
        retained: Readonly<{ msg: ALMessage; pending: ALOutboundPendingAdmission<TPrepared>; }>,
        evidence: ALOutboundReceiptWorkEvidence | undefined
    ): Promise<void> {
        const { msg, pending } = retained;
        evidence?.recordStage('pending-commit');
        const result = await this.dependencies.dispatchAdmission.commit({
            msg,
            batchPredecessorSeqs: [],
            planner: () => toALOutboundRetainedDispatchPlan(msg, pending),
            intent: 'enqueue',
            phase: 'immediate',
            origin: 'drain',
            options: { pendingAdmission: claimed.effect.entry },
            readClaimedRow: () => this.dependencies.readClaimedRow(claimed.claim)
        });
        evidence?.recordAdmission(result.computed.verdict.kind, result.committed);
        evidence?.recordStage('pending-settlement');
        this.dependencies.settlements({
            kind: 'admission',
            msgId: pending.message.msgId,
            traceId: msg.id.traceId,
            verdict: result.computed.verdict,
            trackedReceiptAlgo: result.computed.trackedReceiptAlgo
        });
        this.writeRelayForwardEnd(msg, result.computed.verdict);
    }

    /**
     * A relay's forward retained pending ends here, so its refusal is stated as the forward's own enqueue would be. A
     * runtime without `relayForward` (WS client and server) holds only its own sends.
     */
    private writeRelayForwardEnd(msg: ALMessage, verdict: ALDeliveryAdmissionVerdict | undefined): void {
        const runtime = this.dependencies.runtime;
        if (verdict !== undefined && isALOutboundRelayForwardRow(msg.id.senderId, runtime.relayForward?.peerId)) {
            writeALOutboundRelayForwardDiagnostic(runtime.diagnostics, msg, verdict);
        }
    }

    /**
     * A throwing carrier, admission read or receipt read still ends the attempt this owner already
     * stated: without this the work loop reschedules and the retry restates `attempt-started`
     * under the same id, leaving the first attempt open forever.
     */
    async writePreparedMessage(send: ALOutboundMessageEffects.PreparedSend<TPrepared>): Promise<ALWorkAttemptResult> {
        try {
            return await this.writeAttemptedSend(send);
        }
        catch (error) {
            this.dependencies.settlements({
                kind: 'attempt-settled',
                msgId: send.payload.message.msgId,
                traceId: send.lifecycle.canonicalMessage.id.traceId,
                attemptId: send.attemptId,
                outcome: 'failed',
                submissionAttempted: false,
                detail: toError(error).message,
                willRetry: true
            });
            throw error;
        }
    }

    private async writeAttemptedSend(
        send: ALOutboundMessageEffects.PreparedSend<TPrepared>
    ): Promise<ALWorkAttemptResult> {
        const { lifecycle } = send;
        const msgId = send.payload.message.msgId;
        const traceId = lifecycle.canonicalMessage.id.traceId;
        const guards = await this.dependencies.admissionStore.readSendGuards(
            lifecycle.canonicalMessage,
            send.payload.pastEnd ? 'past-end' : 'receipted'
        );
        if (guards.kind === 'superseded') {
            return this.writeSupersededBeforeTransport(send, msgId, traceId);
        }
        // An ended message, or a complete receipt, already stated its settlement; this attempt owes none of its own.
        if (guards.kind === 'ended' || (guards.receiptState && isALOutboundReceiptComplete(guards.receiptState))) {
            return { status: 'completed' };
        }
        if (lifecycle.expiresAtMs !== undefined && lifecycle.expiresAtMs <= this.readNowMs()) {
            this.dependencies.settlements({
                kind: 'expired',
                msgId,
                traceId,
                detail: 'The message deadline passed before its carrier ran.'
            });
            return { status: 'completed' };
        }
        // The abort can land here -- inside the pre-transport read -- before the carrier ever runs;
        // this attempt already stated `attempt-started`, so it terminates its own settlement here, the
        // same way a throwing carrier does (`writePreparedMessage`'s catch), instead of leaving it open.
        if (lifecycle.signal.aborted) {
            return this.writeCancelledBeforeTransport(send, msgId);
        }
        const canonicalMessage = toALOutboundCopyAtSend(
            lifecycle.canonicalMessage,
            this.dependencies.runtime.carrier,
            guards.carrierPriorSeq
        );
        return await this.writeTransportAttempt(send, { ...lifecycle, canonicalMessage });
    }

    private writeSupersededBeforeTransport(
        send: ALOutboundMessageEffects.PreparedSend<TPrepared>,
        msgId: string,
        traceId: string
    ): ALWorkAttemptResult {
        this.dependencies.settlements(
            toALOutboundSupersededAttemptSettlement({ msgId, traceId, attemptId: send.attemptId })
        );
        return { status: 'completed' };
    }

    /** The carrier sends the copy the lifecycle names: the canonical message with its carrier prior as of this send. */
    private async writeTransportAttempt(
        send: ALOutboundMessageEffects.PreparedSend<TPrepared>,
        lifecycle: ALOutboundMessageRuntime.SendLifecycle
    ): Promise<ALWorkAttemptResult> {
        const runtime = this.dependencies.runtime;
        const retry = retryAfterAttempt(DEFAULT_RESOURCE_INBOX_RETRY_POLICY, send.attempts, runtime.random());
        const sendResult = await runtime.sendPreparedMessage(send.payload.prepared, send.payload.phase, lifecycle);
        const timing = {
            observedAtMs: this.readNowMs(),
            retryDelayMs: retry.delayMs ?? 0,
            expiresAtMs: lifecycle.expiresAtMs
        };
        if (sendResult.status === 'queued') {
            return {
                status: 'retained',
                settled: sendResult.settled.then((settled) =>
                    this.writeSettledSend(send, settled, { ...timing, observedAtMs: this.readNowMs() })
                )
            };
        }
        return this.writeSettledSend(send, sendResult, timing);
    }

    /** A started attempt the abort reached before its carrier ran states its own terminal settlement. */
    private writeCancelledBeforeTransport(
        send: ALOutboundMessageEffects.PreparedSend<TPrepared>,
        msgId: string
    ): ALWorkOutcome {
        if (isALWorkClaimLost(send.lifecycle.signal)) {
            return this.writeLostClaimAttempt(send, false);
        }
        this.dependencies.settlements({
            kind: 'attempt-settled',
            msgId,
            traceId: send.lifecycle.canonicalMessage.id.traceId,
            attemptId: send.attemptId,
            outcome: 'cancelled',
            submissionAttempted: false,
            detail: 'The message was cancelled before its carrier ran.',
            willRetry: false
        });
        return { status: 'completed' };
    }

    /**
     * An attempt its lost claim cancelled. The claim may have been taken over, ended or expired, so whether anyone runs
     * the row again is not known here: this owner does not, and the outcome is discarded with the release the lost
     * claim skips. The attempt does not end the message either; the row's state decides that.
     */
    private writeLostClaimAttempt(
        send: ALOutboundMessageEffects.PreparedSend<TPrepared>,
        submissionAttempted: boolean
    ): ALWorkOutcome {
        this.dependencies.settlements({
            kind: 'attempt-settled',
            msgId: send.payload.message.msgId,
            traceId: send.lifecycle.canonicalMessage.id.traceId,
            attemptId: send.attemptId,
            outcome: 'cancelled',
            submissionAttempted,
            detail:
                'The claim of its work row was lost (taken over, ended or expired): this owner does not run it again.',
            willRetry: false
        });
        return { status: 'not-ready', readyAtMs: this.readNowMs() };
    }

    /** The carrier settled one attempt: its outcome is stated, then the deadline that may end the message. */
    private writeSettledSend(
        send: ALOutboundMessageEffects.PreparedSend<TPrepared>,
        settled: ALOutboundSettledSendResult,
        timing: ALOutboundSettlementTiming
    ): ALWorkOutcome {
        if (settled.status === 'cancelled' && isALWorkClaimLost(send.lifecycle.signal)) {
            return this.writeLostClaimAttempt(send, settled.submissionAttempted);
        }
        const disposition = computeALOutboundSendDisposition(settled, timing);
        const msgId = send.payload.message.msgId;
        const traceId = send.lifecycle.canonicalMessage.id.traceId;
        // A `not-ready` attempt the deadline ended carries no meaning of its own: the expiry is the fact.
        if (disposition.expiredDetail === undefined || settled.status !== 'not-ready') {
            this.dependencies.settlements({
                kind: 'attempt-settled',
                msgId,
                traceId,
                attemptId: send.attemptId,
                outcome: settled.status,
                submissionAttempted: settled.submissionAttempted,
                detail: settled.reason,
                willRetry: disposition.outcome.status === 'retry' || disposition.outcome.status === 'not-ready'
            });
        }
        if (disposition.expiredDetail !== undefined) {
            this.dependencies.settlements({ kind: 'expired', msgId, traceId, detail: disposition.expiredDetail });
        }
        return disposition.outcome;
    }

    private readNowMs(): number {
        return this.dependencies.runtime.clock.nowMs();
    }
}

interface ALOutboundSettlementTiming {
    readonly observedAtMs: number;
    readonly retryDelayMs: number;
    readonly expiresAtMs: number | undefined;
}

/** What one settled attempt means for its work row, and whether the deadline ended the message. */
interface ALOutboundSendDisposition {
    readonly outcome: ALWorkOutcome;
    /** Set when the deadline, not the carrier, decided this attempt is the message's last. */
    readonly expiredDetail: string | undefined;
}

/** Why a retained admission never reaches its commit, and the fact it states on the way out. */
interface ALOutboundRetainedAdmissionSkip {
    readonly outcome: ALWorkOutcome;
    /** Absent for disposal alone: a runtime that is going away states nothing about the message. */
    readonly settlement: ALOutboundSettlementFact | undefined;
}

interface ComputeALOutboundRetainedAdmissionSkipInput {
    readonly msgId: string;
    readonly traceId: string;
    readonly expiresAtMs: number;
    readonly nowMs: number;
    readonly disposed: boolean;
    readonly authority: ALOutboundMessageRuntime.PendingAdmissionAuthority;
}

function computeALOutboundSendDisposition(
    result: ALOutboundSettledSendResult,
    timing: ALOutboundSettlementTiming
): ALOutboundSendDisposition {
    if (timing.expiresAtMs !== undefined && timing.observedAtMs >= timing.expiresAtMs) {
        return {
            outcome: { status: 'completed' },
            expiredDetail: 'The message deadline passed before its attempt settled.'
        };
    }
    if (result.status !== 'not-ready' && result.status !== 'failed') {
        return { outcome: { status: 'completed' }, expiredDetail: undefined };
    }
    if (result.status === 'failed') {
        return { outcome: { status: 'retry' }, expiredDetail: undefined };
    }
    const retryAtMs = timing.observedAtMs + Math.max(1, result.retryAfterMs ?? timing.retryDelayMs);
    return {
        outcome: {
            status: 'not-ready',
            readyAtMs: timing.expiresAtMs === undefined ? retryAtMs : Math.min(retryAtMs, timing.expiresAtMs)
        },
        expiredDetail: undefined
    };
}

function computeALOutboundRetainedAdmissionSkip(
    input: ComputeALOutboundRetainedAdmissionSkipInput
): ALOutboundRetainedAdmissionSkip | undefined {
    const { authority } = input;
    if (input.disposed || input.expiresAtMs <= input.nowMs || authority.status === 'rejected') {
        return {
            outcome: { status: 'completed' },
            settlement: toALOutboundRetainedAdmissionSkipSettlement(input)
        };
    }
    if (authority.status === 'not-ready') {
        return {
            outcome: { status: 'not-ready', readyAtMs: input.nowMs + authority.retryAfterMs },
            settlement: {
                kind: 'admission',
                msgId: input.msgId,
                traceId: input.traceId,
                verdict: { kind: 'deferred', reason: 'not-yet-in-sync', detail: authority.reason },
                trackedReceiptAlgo: 'none'
            }
        };
    }
    return undefined;
}

function toALOutboundRetainedAdmissionSkipSettlement(
    input: ComputeALOutboundRetainedAdmissionSkipInput
): ALOutboundSettlementFact | undefined {
    if (input.expiresAtMs <= input.nowMs) {
        return {
            kind: 'expired',
            msgId: input.msgId,
            traceId: input.traceId,
            detail: 'The retained admission reached its deadline before it was replayed.'
        };
    }
    return input.authority.status === 'rejected'
        ? {
            kind: 'admission',
            msgId: input.msgId,
            traceId: input.traceId,
            verdict: { kind: 'refused', reason: 'unauthorized', detail: input.authority.reason },
            trackedReceiptAlgo: 'none'
        }
        : undefined;
}

/** The verdict a skip's terminal settlement states; an expiry is stated as the expired verdict it amounts to. */
function toALOutboundSkippedAdmissionVerdict(
    settlement: ALOutboundSettlementFact
): ALDeliveryAdmissionVerdict | undefined {
    if (settlement.kind === 'admission') {
        return settlement.verdict;
    }
    return settlement.kind === 'expired' ? { kind: 'expired', detail: settlement.detail } : undefined;
}

function toALOutboundRetainedDispatchPlan<TPrepared>(
    msg: ALMessage,
    pending: ALOutboundPendingAdmission<TPrepared>
): ALOutboundDispatchPlan<TPrepared> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: toALOutboundCapturedLane(pending.policy),
        preparedMessages: pending.preparedMessages,
        servedRecipientPeerIds: pending.servedRecipientPeerIds ?? undefined,
        ackTracking: pending.policy.ackTracking ?? undefined,
        retryTracking: pending.policy.retryTracking ?? undefined,
        repairTracking: pending.policy.repairTracking ?? undefined,
        supersedenceTracking: pending.policy.supersedenceTracking ?? undefined,
        fallbackCarrier: pending.policy.fallbackCarrier ?? undefined,
        mintsSequence: pending.policy.mintsSequence,
        recordsSentPositions: pending.policy.recordsSentPositions,
        admittedAudience: pending.policy.admittedAudience,
        admittedConnectionGenerationIds: pending.policy.admittedConnectionGenerationIds,
        receiptProofKeys: pending.policy.receiptProofKeys,
        recipientScope: pending.policy.recipientScope,
        principalTargetId: pending.policy.principalTargetId,
        sessionInvalidation: pending.policy.sessionInvalidation,
        accountView: pending.policy.accountView
    } satisfies
        & ALOutboundDispatchPlan<TPrepared>
        & {
            // `admittedConnections` is read from a stored policy only: no plan carries it until a release writes it.
            [Field in Exclude<keyof ALOutboundCapturedPolicy, 'persist' | 'admittedConnections'>]:
                ALOutboundDispatchPlan<TPrepared>[Field];
        };
}

/**
 * The copy a carrier sends of the canonical message. Over WS it states the carrier prior read for this send. Over RTC
 * it states no origin's word: the word is the WS server's alone, and the durable pairs share their canonical rows, so a
 * row a WS leg's hand-over replaced may hold it while the RTC pair can still send (a hand-over that failed).
 */
function toALOutboundCopyAtSend(
    message: ALMessage,
    carrier: ALDeliveryCarrier,
    carrierPriorSeq: number | undefined
): ALMessage {
    if (carrier === 'rtc') {
        return toALOriginUnstatedMessage(message);
    }
    return message.ordering === undefined || carrierPriorSeq === message.ordering.carrierPriorSeq
        ? message
        : { ...message, ordering: { ...message.ordering, carrierPriorSeq } };
}
