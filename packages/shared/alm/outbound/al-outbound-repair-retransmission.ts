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

/** A repair dispatch as its hint is about to commit it, with the message's sent row as the hint read it. */
export interface ALOutboundRepairDispatchServedInput<TPrepared> {
    /** The sent row names every send its commits wrote, and never drops one. */
    readonly stored: ALStoredOutboundMessage;
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly attemptIdentity: string;
}

/** The phase every requested repair dispatches in: its sends' identities, which the served check compares, name it. */
const AL_OUTBOUND_REPAIR_DISPATCH_PHASE: ALOutboundDispatchPhase = 'immediate';

/**
 * Whether committing the repair dispatch would change no stored value but the versions: an earlier commit wrote every
 * send it plans, and its plan states nothing else a repair commit can write. A plan that states a receipt, a
 * supersedence key or the sent positions it records is never served, whether or not its commit would write them this
 * time (a row that holds positions records none), so a write tied to one of them is never skipped. A repair commit
 * writes no first-hop wait and mints no sequence, so a plan that states either can still be served.
 * The skipped commit would also have renewed the sender-version and message-version rows, and the retention of the
 * message's owner and sent rows, which counts from the message's last commit: after a served repeat, those rows keep
 * the retention of the last commit that wrote a send. None expires before the message's deadline either way.
 * The repair charge asks for any send of the attempt (`hasALOutboundAttemptSend`), this check for every one: a later
 * plan of a charged attempt that adds or re-plans a copy is charged nothing more, and its dispatch still writes that
 * copy, up to the attempt's cap (`isALOutboundRepairAttemptCapped`).
 */
export function isALOutboundRepairDispatchServed<TPrepared>(
    input: ALOutboundRepairDispatchServedInput<TPrepared>
): boolean {
    return !isALOutboundPlanWritingBeyondSends(input.plan) && countUnsentRepairCopies(input) === 0;
}

/** The most plans' worth of sends one repair attempt writes: its first plan's and one re-plan's (D1107). */
const AL_OUTBOUND_REPAIR_ATTEMPT_PLANS = 2;

/**
 * Whether committing the repair dispatch would take its attempt past two plans' worth of sends, the maintainer's cap
 * on uncharged resends (D1107). A hint run again after an expired lease re-plans its copy from the current layout, and
 * a copy no earlier commit sent is a send row and a frame that the attempt's one charge does not pay for: the first
 * plan and one re-plan are sent, and a further distinct copy is neither sent nor charged; the receiver's next renewal
 * covers the gap. Copies already sent count toward the cap but never trip it, so a repeat is left to the served check.
 */
export function isALOutboundRepairAttemptCapped<TPrepared>(
    input: ALOutboundRepairDispatchServedInput<TPrepared>
): boolean {
    const { stored, plan, attemptIdentity } = input;
    const unsent = countUnsentRepairCopies(input);
    const attempt = { msgId: stored.msgId, phase: AL_OUTBOUND_REPAIR_DISPATCH_PHASE, attemptIdentity };
    const sent = stored.sendEffectIds.filter((effectId) => hasALOutboundAttemptSend([effectId], attempt)).length;
    return unsent > 0 && sent + unsent > AL_OUTBOUND_REPAIR_ATTEMPT_PLANS * plan.preparedMessages.length;
}

/** The copies the repair dispatch plans that no commit of its attempt has sent. */
function countUnsentRepairCopies<TPrepared>(input: ALOutboundRepairDispatchServedInput<TPrepared>): number {
    const { stored, plan, attemptIdentity } = input;
    return toALOutboundAttemptSends({
        msgId: stored.msgId,
        phase: AL_OUTBOUND_REPAIR_DISPATCH_PHASE,
        attemptIdentity,
        preparedMessages: plan.preparedMessages
    }).filter(({ effectId }) => !stored.sendEffectIds.includes(effectId)).length;
}

function isALOutboundPlanWritingBeyondSends<TPrepared>(plan: ALOutboundDispatchPlan<TPrepared>): boolean {
    return plan.ackTracking !== undefined ||
        plan.supersedenceTracking?.enabled === true ||
        plan.recordsSentPositions !== undefined;
}

/** A hint's repair of one stored message, read and found by the message's own plan. */
interface ALOutboundRequestedRepairInput<TPrepared> {
    readonly read: ALOutboundRepairReadDto<TPrepared>;
    readonly msg: ALMessage;
    readonly stored: ALStoredOutboundMessage;
    /** The message's repair policy, as its own plan states it. */
    readonly repair: ALOutboundRepairTrackingPlan | undefined;
    readonly request: ALOutboundRepairHint;
    readonly attemptIdentity: string;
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
}

export namespace ALOutboundRepairRetransmission {
    export interface Dependencies<TPrepared> {
        readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
        readonly dispatchAdmission: ALOutboundDispatchAdmission<TPrepared>;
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
     * requester, and one whose dispatch is already served is not committed (`isALOutboundRepairDispatchServed`).
     */
    async retransmitFromRepairHint(
        fallbackMsgId: string,
        request: ALOutboundRepairHint,
        attemptIdentity: string
    ): Promise<void> {
        const trackKey = request.orderingTrackKey;
        if (trackKey === undefined || request.missingRanges.length === 0) {
            await this.repairByMsgId(fallbackMsgId, request, attemptIdentity);
            return;
        }

        const { page, remaining } = computeALSeqRangePage(
            request.missingRanges,
            AL_MESSAGE_RESOURCE_LIMITS.repairPageMessages
        );
        for (const seq of page) {
            const cached = await this.dependencies.admissionStore.readSentMessageByOrdering(trackKey, seq);
            if (cached) {
                await this.repairByMsgId(
                    cached.msgId,
                    request,
                    toALOutboundRepairGapAttemptIdentity(request, trackKey, seq)
                );
            }
        }

        if (remaining.length > 0) {
            await this.commitFollowUpRepairHint(fallbackMsgId, { ...request, missingRanges: remaining });
        }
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

        await this.dependencies.dispatchAdmission.commit({
            msg: sent.msg,
            batchPredecessorSeqs: [],
            planner: this.dependencies.planOutgoingMessage,
            intent: 'repair',
            phase: 'immediate',
            origin: 'repair',
            options: {
                attemptIdentity: options.attemptIdentity
            }
        });
    }

    private async repairByMsgId(
        msgId: string,
        request: ALOutboundRepairHint,
        attemptIdentity: string
    ): Promise<void> {
        const read = await this.dependencies.admissionStore.readRepairMessage(
            msgId,
            (msg, authority) => this.planOwnRow(msg, authority)
        );
        const msg = read.sentSnapshot?.msg;
        // A relay's forwarded copy re-sends only through its own forward, at its receipt windows: no other hint reaches it.
        if (msg && this.isRelayForwardRow(msg)) {
            if (request.trigger === 'ack-timeout') {
                await this.retryRelayForward(read, msg, request, attemptIdentity);
            }
            return;
        }
        const { plan, storedMessage } = read;
        if (!msg || !plan || !storedMessage) {
            console.warn(`No cached outbound message found for repair ${msgId}`);
            return;
        }
        if (plan.dropReason) {
            console.warn(`Skipping outbound repair of a refused re-plan: ${plan.dropReason}`);
            return;
        }
        if (request.trigger === 'ack-timeout') {
            await this.retryMissingAcknowledgements(read, request, attemptIdentity);
            return;
        }
        await this.repairRequestedCopies({
            read,
            msg,
            stored: storedMessage,
            repair: plan.repairTracking,
            request,
            attemptIdentity
        });
    }

    /**
     * A repair the message's policy allows, planned for the hint's requester, and committed unless an earlier commit
     * already served it or its attempt has sent two plans' worth of copies.
     */
    private async repairRequestedCopies(input: ALOutboundRequestedRepairInput<TPrepared>): Promise<void> {
        const { read, msg, stored, repair, request, attemptIdentity } = input;
        if (!repair?.enabled || repair.algo === 'none') {
            return;
        }
        const plan = await this.readRepairPlan(read, request);
        if (plan?.dropReason) {
            console.warn(`Skipping outbound repair dispatch: ${plan.dropReason}`);
            return;
        }
        if (!plan) {
            return;
        }
        const dispatch = { stored, plan, attemptIdentity };
        if (isALOutboundRepairDispatchServed(dispatch) || isALOutboundRepairAttemptCapped(dispatch)) {
            return;
        }
        await this.commitRepairPlan({
            msg,
            plan,
            requesterKey: toALOutboundRepairRequesterKey(request),
            maxAttempts: repair.maxAttempts,
            requestNumber: request.gapRequestNumber,
            attemptIdentity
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
        request: ALOutboundRepairHint,
        attemptIdentity: string
    ): Promise<void> {
        const pending = read.pendingAck;
        const msg = read.sentSnapshot?.msg;
        const plan = read.plan;
        if (!pending || !msg || !plan || isALOutboundReceiptComplete(pending) || pending.maxAttempts <= 0) {
            return;
        }
        const classes = toALOutboundReceiptClasses(pending);
        const owedPeerIds = classes.unconfirmedPeerIds;
        if (
            !this.dependencies.planRepairMessage && isRoomScopedALMessage(msg) &&
            !isOwnHopRetry(plan, this.dependencies.hopPeerIds, owedPeerIds)
        ) {
            return;
        }
        const retryPlan = this.dependencies.planRepairMessage
            ? await this.dependencies.planRepairMessage(msg, {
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
            : plan;
        if (!retryPlan || retryPlan.dropReason) {
            return;
        }
        await this.commitReceiptRetry(msg, retryPlan, attemptIdentity);
    }

    /**
     * A relay's receipt window re-sends its forwarded copy to the child hops the hint names through the relay forward
     * retry, as a retried copy from its origin would. The window already charged the receipt budget, which bounds it.
     */
    private async retryRelayForward(
        read: ALOutboundRepairReadDto<TPrepared>,
        msg: ALMessage,
        request: ALOutboundRepairHint,
        attemptIdentity: string
    ): Promise<void> {
        const pending = read.pendingAck;
        if (!pending || isALOutboundReceiptComplete(pending) || request.failedPeerIds.length === 0) {
            return;
        }
        const retryPlan = await this.dependencies.relayForward?.planRetry(msg, request.failedPeerIds);
        if (!retryPlan || retryPlan.dropReason || retryPlan.preparedMessages.length === 0) {
            const reason = retryPlan?.dropReason ?? 'no route to the late children now';
            console.warn(
                `Skipping relay forward re-send of ${msg.id.msgId} to ${request.failedPeerIds.join(', ')}: ${reason}`
            );
            return;
        }
        await this.commitReceiptRetry(retryPlan.msg, retryPlan, attemptIdentity);
    }

    /**
     * The receipt window that emitted the hint already charged the receipt retry budget. Gap repair has its own policy
     * and must not suppress or charge this retry.
     */
    private async commitReceiptRetry(
        msg: ALMessage,
        retryPlan: ALOutboundDispatchPlan<TPrepared>,
        attemptIdentity: string
    ): Promise<void> {
        await this.dependencies.dispatchAdmission.commit({
            msg,
            batchPredecessorSeqs: [],
            planner: () => retryPlan,
            intent: 'repair',
            phase: 'immediate',
            origin: 'repair',
            options: { attemptIdentity }
        });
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
    private async commitRepairPlan(repair: ALOutboundCommitRepairInput<TPrepared>): Promise<void> {
        const { computed, committed } = await this.dependencies.dispatchAdmission.commit(
            toALOutboundRepairDispatchInput(repair)
        );
        if (committed && computed.verdict.kind === 'skipped' && computed.verdict.reason === 'repair-exhausted') {
            this.settleRepairExhausted(repair.msg, computed.verdict.detail);
        }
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
        }
    };
}

/** Whether the retry replays the sender's own hop: every peer the receipt still owes is one. */
function isOwnHopRetry<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    hopPeerIds: readonly string[] | undefined,
    owedPeerIds: readonly string[]
): boolean {
    return owedPeerIds.length > 0 && owedPeerIds.every((peerId) => isALOutboundOwnHopPeer(plan, hopPeerIds, peerId));
}
