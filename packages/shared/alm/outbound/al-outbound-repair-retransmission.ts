import { isRoomScopedALMessage, type ALMessage } from '../../al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../al-contracts/al-message-resource-limits.ts';
import { computeALSeqRangePage } from '../../al-contracts/al-seq-range.ts';
import { RetryableConflictError } from '../../resilience/try-with-policy.ts';
import type {
    ALOutboundAdmissionStore,
    ALOutboundPlanner,
    ALOutboundPlanningAuthority,
    ALOutboundRepairHint,
    ALOutboundRepairReadDto
} from './admission/al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from './admission/al-outbound-admission-validation.ts';
import { ALOutboundRepairHintPhases } from './al-outbound-commit-phases.ts';
import type { ALOutboundDispatchAdmission } from './al-outbound-dispatch-admission.ts';
import type {
    ALOutboundDispatchPhase,
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime,
    ALOutboundRepairRequest,
    ALOutboundRepairTrackingPlan,
    ALOutboundSettlementEmitter
} from './al-outbound-message-runtime.ts';
import { toALOutboundReceiptClasses } from './control/to-al-outbound-receipt-classes.ts';
import { isALOutboundOwnHopPeer } from './is-al-outbound-own-hop-peer.ts';
import { toALOutboundReadCommitFences } from './message-end/to-al-outbound-message-end-bundle.ts';
import { isALOutboundRelayForwardRow } from './relay-forward/is-al-outbound-relay-forward-row.ts';
import {
    hasALOutboundAttemptSend,
    toALOutboundAttemptSends,
    toALOutboundRepairGapAttemptIdentity,
    toALOutboundRepairHintEffectId,
    toALOutboundRepairRequesterKey
} from './to-al-outbound-effect-id.ts';
import {
    isALOutboundReceiptComplete,
    toALOutboundCompletedHopPeerIds
} from './transition-al-outbound-pending-ack.ts';

interface ALOutboundRetransmitOptions {
    readonly attemptIdentity: string;
}

/** A retransmit's commit: a hint's names the run that made it; a direct retransmit's names none. */
interface ALOutboundRetransmitCommitOptions extends ALOutboundRetransmitOptions {
    readonly repairHint: ALOutboundRepairHintPhases | undefined;
}

/** A repair dispatch as its hint is about to commit it, with the message's sent row as the hint read it. */
export interface ALOutboundRepairDispatchSkipInput<TPrepared> {
    /** The sent row names every send its commits wrote, and never drops one. */
    readonly stored: ALStoredOutboundMessage;
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly attemptIdentity: string;
    /** The claims of the hint's work row so far, this run's included: 1 on its first run. */
    readonly hintClaims: number;
}

/** The phase every requested repair dispatches in: its sends' identities, which the skip check compares, name it. */
const AL_OUTBOUND_REPAIR_DISPATCH_PHASE: ALOutboundDispatchPhase = 'immediate';

/** The claims of a repair hint that may send a copy its attempt has not sent: its first run's and one rerun's (D1107). */
const AL_OUTBOUND_REPAIR_HINT_SENDING_CLAIMS = 2;

/**
 * Whether the hint skips the repair dispatch's commit: the dispatch is served, or its attempt is capped.
 *
 * Served: committing it would change no stored value but the versions. An earlier commit wrote every send it plans,
 * and its plan states nothing else a repair commit can write. A plan that states a receipt, a supersedence key or the
 * sent positions it records is never served, whether or not its commit would write them this time (a row that holds
 * positions records none), so a write tied to one of them is never skipped. A repair commit writes no first-hop wait
 * and mints no sequence, so a plan that states either can still be served. The skipped commit would also have renewed
 * the sender-version and message-version rows, and the retention of the message's owner and sent rows, which counts
 * from the message's last commit: after a served repeat, those rows keep the retention of the last commit that wrote a
 * send. None expires before the message's deadline either way.
 *
 * Capped: the hint has run past its second claim, and its plan adds a copy its attempt has not sent, though the attempt
 * has sent another: the maintainer's cap on uncharged re-plans (D1107). The repair charge asks for any send of the
 * attempt (`hasALOutboundAttemptSend`), so a copy that a hint run again after an expired lease re-plans from the
 * current layout is a send row and a frame that the attempt's one charge does not pay for. Each route's report is its
 * own hint, whose first two claims are never capped, so each reporting route draws its frame. A hint's first run and
 * one rerun send what they plan; a later run sends no copy its attempt has not sent, and the receiver's next renewal
 * covers the gap. The count is the work row's claims, not its sends, so three things follow: a second run that re-sent
 * its first copy still spends the rerun, a claim that failed before it dispatched spends a run, and one hint sends at
 * most two runs' copies. A run whose attempt has sent nothing is never capped, and neither is one whose copies are all
 * sent.
 *
 * A limit the maintainer ruled to state (D1107): the sent row does not name the route of a send, so the attempt's send
 * may be another route's. A hint whose first two claims failed before they dispatched (a storage error, three lost
 * write races in one claim (`AL_OUTBOUND_COMMIT_ATTEMPTS`), a page reload) sends nothing at its third once another
 * route's hint has sent for the attempt, so that route loses its copy, which `main` sends. The receiver has the other
 * route's copy; if that is lost too, its next numbered request brings a fresh one: 1, 2 or 4 s after the request before
 * it, each interval stretched by up to 1.5 (`gapRenewalMaxStretch`), so up to 1.5, 3 or 6 s later. A route capped at
 * request 4, the last of the default budget, gets no further request and no copy.
 */
export function isALOutboundRepairDispatchSkipped<TPrepared>(
    input: ALOutboundRepairDispatchSkipInput<TPrepared>
): boolean {
    const { stored, plan, attemptIdentity } = input;
    const attempt = { msgId: stored.msgId, phase: AL_OUTBOUND_REPAIR_DISPATCH_PHASE, attemptIdentity };
    const isEveryCopySent = toALOutboundAttemptSends({ ...attempt, preparedMessages: plan.preparedMessages })
        .every(({ effectId }) => stored.sendEffectIds.includes(effectId));
    if (isEveryCopySent) {
        return !isALOutboundPlanWritingBeyondSends(plan);
    }
    return input.hintClaims > AL_OUTBOUND_REPAIR_HINT_SENDING_CLAIMS &&
        hasALOutboundAttemptSend(stored.sendEffectIds, attempt);
}

function isALOutboundPlanWritingBeyondSends<TPrepared>(plan: ALOutboundDispatchPlan<TPrepared>): boolean {
    return plan.ackTracking !== undefined ||
        plan.supersedenceTracking?.enabled === true ||
        plan.recordsSentPositions !== undefined;
}

/** What a receipt retry of a hint's run dispatches under: the hint's request, its attempt, and its run's phases. */
interface ALOutboundHintDispatch {
    readonly request: ALOutboundRepairHint;
    readonly attemptIdentity: string;
    readonly phases: ALOutboundRepairHintPhases;
}

/** A hint's repair of one stored message, read and found by the message's own plan. */
interface ALOutboundRequestedRepairInput<TPrepared> {
    readonly read: ALOutboundRepairReadDto<TPrepared>;
    readonly msg: ALMessage;
    readonly stored: ALStoredOutboundMessage;
    /** The message's repair policy, as its own plan states it. */
    readonly repair: ALOutboundRepairTrackingPlan | undefined;
    readonly run: ALOutboundRepairRetransmission.HintRun;
    readonly phases: ALOutboundRepairHintPhases;
}

export interface ALOutboundCommitRepairInput<TPrepared> {
    readonly msg: ALMessage;
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    /** The requester the attempt is charged to: `toALOutboundRepairRequesterKey` of its hint. */
    readonly requesterKey: string;
    readonly maxAttempts: number;
    /** The hint's gap request number, which the requester's count is charged up to; `undefined` for an unnumbered hint. */
    readonly requestNumber: number | undefined;
    readonly attemptIdentity: string;
    /** The hint's run that commits the repair, and what it spent before it; undefined for a repair no hint's run made. */
    readonly repairHint: ALOutboundRepairHintPhases | undefined;
}

export namespace ALOutboundRepairRetransmission {
    /** One run of a repair hint, on one message: the hint's own, or a sequence of its page under that sequence's attempt. */
    export interface HintRun {
        readonly msgId: string;
        readonly request: ALOutboundRepairHint;
        /** The hint's work row, which every dispatch of the run names as `repairHintEffectId`. */
        readonly effectId: string;
        /** The hint's own run's is its work row's effect id; a sequence of its page has that sequence's attempt. */
        readonly attemptIdentity: string;
        /** The claims of the hint's work row so far, this run's included: 1 on its first run. */
        readonly claims: number;
    }

    export interface Dependencies<TPrepared> {
        readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
        readonly dispatchAdmission: ALOutboundDispatchAdmission<TPrepared>;
        /** The clock a hint run's reads and repair plan are timed on, for the dispatch's `commit-phases`. */
        readonly clock: ALOutboundMessageRuntime.Clock;
        readonly planOutgoingMessage: ALOutboundPlanner<TPrepared>;
        readonly planRepairMessage:
            | ((
                msg: ALMessage,
                request: ALOutboundRepairRequest
            ) => Promise<ALOutboundDispatchPlan<TPrepared> | undefined>)
            | undefined;
        /** How this owner relays others' copies; undefined when it never relays. */
        readonly relayForward: ALOutboundMessageRuntime.RelayForward<TPrepared> | undefined;
        /** The composition's fixed hops, the sender's own beside a plan's tracked next hops; undefined for none. */
        readonly hopPeerIds: readonly string[] | undefined;
        /** The lane's guarded emitter: where a spent repair budget states that its message is skipped. */
        readonly settlements: ALOutboundSettlementEmitter;
    }
}

/**
 * Turns a repair hint into a new dispatch admission; the retry schedule that emitted the hint is elsewhere.
 * Without a repair planner a room-scoped message is retried along the sender's own hop only, so a retry
 * never widens a room audience.
 */
export class ALOutboundRepairRetransmission<TPrepared> {
    private readonly dependencies: ALOutboundRepairRetransmission.Dependencies<TPrepared>;

    constructor(dependencies: ALOutboundRepairRetransmission.Dependencies<TPrepared>) {
        this.dependencies = dependencies;
    }

    /**
     * Serves one page of the hint's missing sequences, ascending, and re-commits the rest as one follow-up
     * hint, so a wide gap costs a bounded page of indexed reads and dispatch commits per execution. A hint
     * without ordering, or without ranges, repairs the message it names instead. A page whose sequences
     * have left the sent cache retransmits nothing: the message the hint names is not the gap. Each paged
     * sequence is repaired under its own gap attempt identity, which names the request's number; the
     * fallback, an ack-timeout's included, keeps the hint's identity. Every repair is charged to the hint's
     * requester, and one whose dispatch is served or capped is not committed (`isALOutboundRepairDispatchSkipped`).
     * Answers the send rows of the dispatches it committed, which its lane runs next (D1125); the follow-up hint of
     * a paged request is not among them and waits for its place, so one request's run names at most a page of sends.
     */
    async retransmitFromRepairHint(run: ALOutboundRepairRetransmission.HintRun): Promise<readonly string[]> {
        const { request } = run;
        const trackKey = request.orderingTrackKey;
        if (trackKey === undefined || request.missingRanges.length === 0) {
            return await this.repairByMsgId(run, this.createHintPhases(run.effectId));
        }

        const { page, remaining } = computeALSeqRangePage(
            request.missingRanges,
            AL_MESSAGE_RESOURCE_LIMITS.repairPageMessages
        );
        const sendEffectIds: string[] = [];
        for (const seq of page) {
            const phases = this.createHintPhases(run.effectId);
            const cached = await phases.withRead(() =>
                this.dependencies.admissionStore.readSentMessageByOrdering(trackKey, seq)
            );
            if (cached) {
                sendEffectIds.push(
                    ...await this.repairByMsgId({
                        ...run,
                        msgId: cached.msgId,
                        attemptIdentity: toALOutboundRepairGapAttemptIdentity(request, trackKey, seq)
                    }, phases)
                );
            }
        }

        if (remaining.length > 0) {
            await this.commitFollowUpRepairHint(run.msgId, { ...request, missingRanges: remaining });
        }
        return sendEffectIds;
    }

    async retransmitByMsgId(
        msgId: string,
        options: ALOutboundRetransmitOptions
    ): Promise<void> {
        const sent = await this.dependencies.admissionStore.readSentMessage(msgId);
        if (!sent) {
            console.warn(`No cached outbound message found for retransmit ${msgId}`);
            return;
        }

        await this.commitRetransmit(sent.msg, this.dependencies.planOutgoingMessage, {
            attemptIdentity: options.attemptIdentity,
            repairHint: undefined
        });
    }

    /** The phases of one dispatch of a hint's run, timed on the owner's clock. */
    private createHintPhases(effectId: string): ALOutboundRepairHintPhases {
        const { clock } = this.dependencies;
        return new ALOutboundRepairHintPhases({ effectId, nowMs: () => clock.nowMs() });
    }

    /** The send rows the run's dispatch of one message committed; none when it committed nothing. */
    private async repairByMsgId(
        run: ALOutboundRepairRetransmission.HintRun,
        phases: ALOutboundRepairHintPhases
    ): Promise<readonly string[]> {
        const { msgId, request, attemptIdentity } = run;
        const read = await phases.withRead(() =>
            this.dependencies.admissionStore.readRepairMessage(
                msgId,
                (msg, authority) => this.planOwnRow(msg, authority)
            )
        );
        const msg = read.sentSnapshot?.msg;
        // A relay's forwarded copy re-sends only through its own forward, at its receipt windows: no other hint reaches it.
        if (msg && this.isRelayForwardRow(msg)) {
            return request.trigger === 'ack-timeout'
                ? await this.retryRelayForward(read, msg, { request, attemptIdentity, phases })
                : [];
        }
        const { plan, storedMessage } = read;
        if (!msg || !plan || !storedMessage) {
            console.warn(`No cached outbound message found for repair ${msgId}`);
            return [];
        }
        if (plan.dropReason) {
            console.warn(`Skipping outbound repair of a refused re-plan: ${plan.dropReason}`);
            return [];
        }
        if (request.trigger === 'ack-timeout') {
            return await this.retryMissingAcknowledgements(read, { request, attemptIdentity, phases });
        }
        return await this.repairRequestedCopies({
            read,
            msg,
            stored: storedMessage,
            repair: plan.repairTracking,
            run,
            phases
        });
    }

    /**
     * A repair the message's policy allows, planned for the hint's requester, and committed unless an earlier commit
     * already served it or its hint has run past its rerun (`isALOutboundRepairDispatchSkipped`).
     */
    private async repairRequestedCopies(input: ALOutboundRequestedRepairInput<TPrepared>): Promise<readonly string[]> {
        const { read, msg, stored, repair, run, phases } = input;
        const { request, attemptIdentity } = run;
        if (!repair?.enabled || repair.algo === 'none') {
            return [];
        }
        const plan = await phases.withPlan(() => this.readRepairPlan(read, request));
        if (plan?.dropReason) {
            console.warn(`Skipping outbound repair dispatch: ${plan.dropReason}`);
            return [];
        }
        if (!plan || isALOutboundRepairDispatchSkipped({ stored, plan, attemptIdentity, hintClaims: run.claims })) {
            return [];
        }
        return await this.commitRepairPlan({
            msg,
            plan,
            requesterKey: toALOutboundRepairRequesterKey(request),
            maxAttempts: repair.maxAttempts,
            requestNumber: request.gapRequestNumber,
            attemptIdentity,
            repairHint: phases
        });
    }

    /**
     * The rest of a hint as one new hint, fenced on the sender's and the message's versions like every hint commit. A conflict
     * retries the whole execution: its page dispatches are deduplicated by their effect identities.
     */
    private async commitFollowUpRepairHint(msgId: string, request: ALOutboundRepairHint): Promise<void> {
        const read = await this.dependencies.admissionStore.readRepairMessage(
            msgId,
            this.dependencies.planOutgoingMessage
        );
        const msg = read.sentSnapshot?.msg;
        const expiresAtMs = read.storedMessage?.reference.expiresAtMs;
        if (!msg || expiresAtMs === undefined) {
            return;
        }

        const status = await this.dependencies.admissionStore.commitBundle({
            senderId: msg.id.senderId,
            ...toALOutboundReadCommitFences({ originPeerId: msg.id.senderId, msgId }, read),
            mutations: [],
            durableEffects: [{
                effectId: toALOutboundRepairHintEffectId(msgId, request),
                expireAtTimestamp: expiresAtMs,
                payload: { kind: 'repair-hint', msgId, request }
            }],
            endedTimeoutEffectIds: [],
            endedSends: []
        });
        if (status === 'conflict') {
            throw new RetryableConflictError('Outbound repair follow-up hint commit conflict');
        }
    }

    /** The terminal statement of a message whose repair budget a committed dispatch found spent for a requester. */
    private settleRepairExhausted(message: ALMessage, detail: string): void {
        this.dependencies.settlements({
            kind: 'admission',
            msgId: message.id.msgId,
            traceId: message.id.traceId,
            trackedReceiptAlgo: 'none',
            verdict: { kind: 'skipped', reason: 'repair-exhausted', detail }
        });
    }

    private async readRepairPlan(
        read: ALOutboundRepairReadDto<TPrepared>,
        request: ALOutboundRepairHint
    ): Promise<ALOutboundDispatchPlan<TPrepared> | undefined> {
        const msg = read.sentSnapshot?.msg;
        const plan = read.plan;
        const repair = plan?.repairTracking;
        if (!msg || !plan || !repair) {
            return undefined;
        }
        if (!this.dependencies.planRepairMessage) {
            return isRoomScopedALMessage(msg) && !this.isOwnHopRepair(plan, request) ? undefined : plan;
        }
        return await this.dependencies.planRepairMessage(msg, {
            ...request,
            refusedPeerIds: [],
            completedHopPeerIds: [],
            repair,
            recipientScope: plan.recipientScope,
            principalTargetId: plan.principalTargetId,
            sessionInvalidation: plan.sessionInvalidation,
            accountView: plan.accountView,
            admittedAudience: plan.admittedAudience,
            admittedConnectionGenerationIds: plan.admittedConnectionGenerationIds,
            referenceKey: read.storedMessage?.reference.key
        });
    }

    private async retryMissingAcknowledgements(
        read: ALOutboundRepairReadDto<TPrepared>,
        hint: ALOutboundHintDispatch
    ): Promise<readonly string[]> {
        const { request, attemptIdentity, phases } = hint;
        const pending = read.pendingAck;
        const msg = read.sentSnapshot?.msg;
        const plan = read.plan;
        if (!pending || !msg || !plan || isALOutboundReceiptComplete(pending) || pending.maxAttempts <= 0) {
            return [];
        }
        const classes = toALOutboundReceiptClasses(pending);
        const owedPeerIds = classes.unconfirmedPeerIds;
        if (
            !this.dependencies.planRepairMessage && isRoomScopedALMessage(msg) &&
            !isOwnHopRetry(plan, this.dependencies.hopPeerIds, owedPeerIds)
        ) {
            return [];
        }
        const { planRepairMessage } = this.dependencies;
        const retryPlan = planRepairMessage
            ? await phases.withPlan(() =>
                planRepairMessage(msg, {
                    ...request,
                    recipientScope: plan.recipientScope,
                    principalTargetId: plan.principalTargetId,
                    sessionInvalidation: plan.sessionInvalidation,
                    accountView: plan.accountView,
                    admittedAudience: plan.admittedAudience,
                    admittedConnectionGenerationIds: plan.admittedConnectionGenerationIds,
                    referenceKey: read.storedMessage?.reference.key,
                    failedPeerIds: owedPeerIds,
                    refusedPeerIds: classes.refusedPeerIds,
                    completedHopPeerIds: toALOutboundCompletedHopPeerIds(read.acks),
                    repair: { enabled: true, algo: 'retransmit', maxAttempts: pending.maxAttempts }
                })
            )
            : plan;
        if (!retryPlan || retryPlan.dropReason) {
            return [];
        }
        return await this.commitRetransmit(msg, () => retryPlan, { attemptIdentity, repairHint: phases });
    }

    /**
     * A relay's receipt window re-sends its forwarded copy to the child hops the hint names through the relay forward
     * retry, as a retried copy from its origin would. The window already charged the receipt budget, which bounds it.
     */
    private async retryRelayForward(
        read: ALOutboundRepairReadDto<TPrepared>,
        msg: ALMessage,
        hint: ALOutboundHintDispatch
    ): Promise<readonly string[]> {
        const { request, attemptIdentity, phases } = hint;
        const pending = read.pendingAck;
        if (!pending || isALOutboundReceiptComplete(pending) || request.failedPeerIds.length === 0) {
            return [];
        }
        const retryPlan = await phases.withPlan(async () =>
            await this.dependencies.relayForward?.planRetry(msg, request.failedPeerIds)
        );
        if (!retryPlan || retryPlan.dropReason || retryPlan.preparedMessages.length === 0) {
            const reason = retryPlan?.dropReason ?? 'no route to the late children now';
            console.warn(
                `Skipping relay forward re-send of ${msg.id.msgId} to ${request.failedPeerIds.join(', ')}: ${reason}`
            );
            return [];
        }
        return await this.commitRetransmit(retryPlan.msg, () => retryPlan, {
            attemptIdentity,
            repairHint: phases
        });
    }

    /**
     * Direct retransmits use the outgoing planner. Receipt retries supply the plan for the missing hops,
     * already charged by the receipt window. Neither path charges the requester's gap repair budget.
     */
    private async commitRetransmit(
        msg: ALMessage,
        planner: ALOutboundPlanner<TPrepared>,
        options: ALOutboundRetransmitCommitOptions
    ): Promise<readonly string[]> {
        const committed = await this.dependencies.dispatchAdmission.commit({
            msg,
            batchPredecessorSeqs: [],
            planner,
            intent: 'repair',
            phase: 'immediate',
            origin: 'repair',
            options: { attemptIdentity: options.attemptIdentity },
            repairHint: options.repairHint
        });
        return toALOutboundCommittedSendEffectIds(committed);
    }

    /** The origin's plan of a row this owner sends itself; a relay's forward row, which its relay forward plans, has none. */
    private planOwnRow(
        msg: ALMessage,
        authority: ALOutboundPlanningAuthority | undefined
    ): ALOutboundDispatchPlan<TPrepared> | undefined {
        return this.isRelayForwardRow(msg) ? undefined : this.dependencies.planOutgoingMessage(msg, authority);
    }

    private isRelayForwardRow(msg: ALMessage): boolean {
        return isALOutboundRelayForwardRow(msg.id.senderId, this.dependencies.relayForward?.peerId);
    }

    /**
     * Whether the gap or repair hint replays the sender's own hop: that hop asked for its own copy. The
     * peers a receipt still owes rule the ack-timeout path (`isOwnHopRetry`), not a gap.
     */
    private isOwnHopRepair(plan: ALOutboundDispatchPlan<TPrepared>, request: ALOutboundRepairHint): boolean {
        return request.requestedByPeerId !== undefined &&
            isALOutboundOwnHopPeer(plan, this.dependencies.hopPeerIds, request.requestedByPeerId);
    }

    /**
     * Dispatch admission charges the budget under the sender's fence and answers `repair-exhausted` when it finds the
     * budget spent, in the commit that ends the message; only that commit's success, never a read of this owner's
     * own, states the exhaustion, so it is stated once across replays and reloads.
     */
    private async commitRepairPlan(repair: ALOutboundCommitRepairInput<TPrepared>): Promise<readonly string[]> {
        const result = await this.dependencies.dispatchAdmission.commit(toALOutboundRepairDispatchInput(repair));
        const { computed, committed } = result;
        if (committed && computed.verdict.kind === 'skipped' && computed.verdict.reason === 'repair-exhausted') {
            this.settleRepairExhausted(repair.msg, computed.verdict.detail);
        }
        return toALOutboundCommittedSendEffectIds(result);
    }
}

/** The dispatch a requested repair commits: its plan's copies, charged to its requester under its attempt's identity. */
export function toALOutboundRepairDispatchInput<TPrepared>(
    repair: ALOutboundCommitRepairInput<TPrepared>
): ALOutboundDispatchAdmission.Input<TPrepared> {
    return {
        msg: repair.msg,
        batchPredecessorSeqs: [],
        planner: () => repair.plan,
        intent: 'repair',
        phase: AL_OUTBOUND_REPAIR_DISPATCH_PHASE,
        origin: 'repair',
        options: {
            repairBudget: {
                requesterKey: repair.requesterKey,
                maxAttempts: repair.maxAttempts,
                requestNumber: repair.requestNumber
            },
            attemptIdentity: repair.attemptIdentity
        },
        repairHint: repair.repairHint
    };
}

/** The send rows a repair dispatch's commit wrote; none for a commit that lost or wrote no send. */
function toALOutboundCommittedSendEffectIds<TPrepared>(
    result: ALOutboundDispatchAdmission.Result<TPrepared>
): readonly string[] {
    const effects = result.committed ? result.computed.bundle?.durableEffects ?? [] : [];
    return effects.filter((effect) => effect.payload.kind === 'send-prepared').map((effect) => effect.effectId);
}

/** Whether the retry replays the sender's own hop: every peer the receipt still owes is one. */
function isOwnHopRetry<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    hopPeerIds: readonly string[] | undefined,
    owedPeerIds: readonly string[]
): boolean {
    return owedPeerIds.length > 0 && owedPeerIds.every((peerId) => isALOutboundOwnHopPeer(plan, hopPeerIds, peerId));
}
