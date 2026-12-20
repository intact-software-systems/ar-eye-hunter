import { isRoomScopedALMessage, type ALMessage } from '../../al-contracts/al-contract.ts';
import { decodeALPeerControlMessage, type ALPeerControlMessage } from '../../al-contracts/al-control.ts';
import { resolveALMessageExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { IndexedDbTransactionTimings } from '../../persistence/indexed-db-transaction-timings.ts';
import { RetryableConflictError } from '../../resilience/try-with-policy.ts';
import type { ALOutboundPendingAckSnapshot } from '../al-runtime-state-snapshots.ts';
import type { ALWorkClaimRun } from '../work/al-work-loop.ts';
import type { ALWorkOutcome } from '../work/al-work-queue-port.ts';
import type {
    ALOutboundAdmissionStore,
    ALOutboundCommitBundle,
    ALOutboundDurableEffectWrite,
    ALOutboundPlanner,
    ALOutboundRepairReadDto
} from './admission/al-outbound-admission-store.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime,
    ALOutboundRepairRequest,
    ALOutboundRuntimeDiagnosticsSink,
    ALOutboundSettlementEmitter,
    ALOutboundSettlementFact
} from './al-outbound-message-runtime.ts';
import { toALOutboundWorkKey } from './al-outbound-work-entry.ts';
import { computeALOutboundAttemptDeadline } from './attempt-deadline/compute-al-outbound-attempt-deadline.ts';
import { readALOutboundSendAttemptHeld } from './attempt-deadline/read-al-outbound-send-attempt-held.ts';
import type { ALOutboundControlSource } from './compute-al-outbound-control-admission.ts';
import { toALOutboundAdmissionVerdict } from './compute-al-outbound-dispatch.ts';
import type { ALOutboundControlAdmission, ALOutboundPendingControl } from './control/al-outbound-control-admission.ts';
import { isALOutboundRepairAuthorityControl } from './control/is-al-outbound-expected-repair-peer.ts';
import type { ALOutboundControlAdmissionResult } from './control/read-al-outbound-recipient-proof.ts';
import { resolveALOutboundReplanRefusalSettlement } from './control/resolve-al-outbound-replan-refusal-settlement.ts';
import {
    isALOutboundRepairHintControl,
    toALOutboundControlRepairHint,
    toALOutboundControlRepairHintEffectId
} from './control/to-al-outbound-control-repair-hint.ts';
import { toALOutboundEndReceiptBundle } from './control/to-al-outbound-end-receipt-bundle.ts';
import {
    isALOutboundReceiptRefused,
    toALOutboundReceiptClasses,
    toALOutboundStandingRefusals
} from './control/to-al-outbound-receipt-classes.ts';
import {
    toALOutboundHopRefusedFact,
    toALOutboundReceiptExhaustedFact
} from './control/to-al-outbound-receipt-exhausted-fact.ts';
import {
    ALOutboundControlAdmissionPhases,
    writeALOutboundControlAdmissionDiagnostic,
    type ALOutboundControlAdmissionPass
} from './control/write-al-outbound-control-admission-diagnostic.ts';
import { isALOutboundOwnHopPeer } from './is-al-outbound-own-hop-peer.ts';
import { isALOutboundReceiptRowKept } from './message-end/is-al-outbound-receipt-row-kept.ts';
import {
    toALOutboundReadCommitFences,
    toALOutboundReadMessageEndBundle,
    type ALOutboundMessageEndRead
} from './message-end/to-al-outbound-message-end-bundle.ts';
import { isALOutboundRelayForwardRow } from './relay-forward/is-al-outbound-relay-forward-row.ts';
import { toALOutboundLateChildPeerIds } from './relay-forward/to-al-outbound-late-child-peer-ids.ts';
import type { ALOutboundNotYetInSyncRetryPolicy } from './repair-budget/compute-al-outbound-not-yet-in-sync-retry.ts';
import { toALOutboundAckTimeoutEffectId, toALOutboundEffectId } from './to-al-outbound-effect-id.ts';
import { isALOutboundReceiptComplete } from './transition-al-outbound-pending-ack.ts';

export namespace ALOutboundRepairAdmission {
    export interface Dependencies<TPrepared> {
        readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
        readonly controlAdmission: ALOutboundControlAdmission<TPrepared>;
        readonly clock: ALOutboundMessageRuntime.Clock;
        readonly planOutgoingMessage: ALOutboundPlanner<TPrepared>;
        readonly planRepairMessage:
            | ((
                msg: ALMessage,
                request: ALOutboundRepairRequest
            ) => Promise<ALOutboundDispatchPlan<TPrepared> | undefined>)
            | undefined;
        /** The composition's fixed hops, the sender's own beside a plan's tracked next hops; undefined for none. */
        readonly hopPeerIds: readonly string[] | undefined;
        /** This owner's own peer when it relays others' copies; undefined when it never relays. */
        readonly relayPeerId: string | undefined;
        readonly diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
        /** The pair's recorder; undefined unless the page records IndexedDB transactions. A peer control's admission states its window. */
        readonly transactionTimings: IndexedDbTransactionTimings | undefined;
        /**
         * The lane's guarded emitter: where a receipt and a not-yet-in-sync budget state that they ran out, and a
         * receipt whose message a revoked publisher may no longer re-send states that refusal.
         */
        readonly settlements: ALOutboundSettlementEmitter;
    }

    /** A receipt the `ack-timeout` schedule retries, with the message deadline that ends it. */
    export interface RetriedReceipt {
        readonly msg: ALMessage;
        readonly pending: ALOutboundPendingAckSnapshot;
        readonly messageExpiresAtMs: number;
    }

    /** A peer control's verdict, and the repair-hint row a committed one names for its lane to run next (D1125). */
    export interface Admitted {
        readonly result: ALOutboundControlAdmissionResult;
        /**
         * The hint row of the request a committed gap NACK or repair request raises: its commit wrote it, unless the
         * request's other control committed it first; undefined for any other control or verdict.
         */
        readonly repairHintEffectId: string | undefined;
    }

    /** A parked control's replay, as its claim releases it, with the hint row a committed replay names. */
    export interface Replayed {
        readonly outcome: ALWorkOutcome;
        readonly repairHintEffectId: string | undefined;
    }

    /** The read a receipt's next window commits under the fences of, and the peers its repair hint retries. */
    export interface NextAckWindow {
        readonly read: ALOutboundMessageEndRead;
        /** Undefined when the window hints no repair. */
        readonly retriedPeerIds: readonly string[] | undefined;
    }
}

/**
 * Turns persisted control/ACK/repair state into new durable admission commits; never sends directly.
 * Without a repair planner a room-scoped gap, repair or not-yet-in-sync control carries authority only when the
 * sender's own hop sent it, the one repair that cannot widen a room audience. That hop retains a room send it answers
 * not-yet-in-sync, so the answer ends a WS client's first-hop wait and schedules no retry here.
 */
export class ALOutboundRepairAdmission<TPrepared> {
    private static readonly NOT_YET_IN_SYNC_RETRY_DELAY_MS = 50;
    private static readonly ABSORBED_REQUEST: ALOutboundControlAdmissionResult = {
        kind: 'duplicate',
        reason: 'AL repair request is already held as its repair hint'
    };
    private readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
    private readonly dependencies: ALOutboundRepairAdmission.Dependencies<TPrepared>;

    constructor(dependencies: ALOutboundRepairAdmission.Dependencies<TPrepared>) {
        this.dependencies = dependencies;
        this.admissionStore = dependencies.admissionStore;
    }

    /** A control on its arrival at its lane at `arrivedAtMs`, so the wait for its turn is stated with its verdict. */
    async acceptControlMessage(
        msg: ALMessage,
        source: ALOutboundControlSource,
        arrivedAtMs: number
    ): Promise<ALOutboundRepairAdmission.Admitted> {
        return await this.admitControl({ msg, source }, { kind: 'arrival', arrivedAtMs });
    }

    /**
     * A retained control admission owes the same authority check, retry policy read and stated verdict the direct path
     * makes, with the run of the claim that replays it: the authority may have ended since it parked.
     */
    async replayControlAdmission(
        payload: ALOutboundPendingControl,
        claimRun: ALWorkClaimRun
    ): Promise<ALOutboundRepairAdmission.Replayed> {
        if (payload.expiresAtMs <= this.dependencies.clock.nowMs()) {
            return { outcome: { status: 'completed' }, repairHintEffectId: undefined };
        }
        const { result, repairHintEffectId } = await this.admitControl(payload, { kind: 'replay', claimRun });
        return { outcome: { status: result.kind === 'pending-control' ? 'retry' : 'completed' }, repairHintEffectId };
    }

    /**
     * A request whose hint row is already held is absorbed before anything else is read (D1125): its other control
     * wrote that row, so this one could add no work, and the row, whatever it holds now, keeps the request's identity.
     */
    private async admitControl(
        arrival: Pick<ALOutboundPendingControl, 'msg' | 'source'>,
        pass: ALOutboundControlAdmissionPass
    ): Promise<ALOutboundRepairAdmission.Admitted> {
        const decoded = decodeALPeerControlMessage(arrival.msg);
        if (decoded.left) {
            return { result: { kind: 'not-handled' }, repairHintEffectId: undefined };
        }
        const control = decoded.right!;
        const { clock } = this.dependencies;
        const phases = new ALOutboundControlAdmissionPhases({
            nowMs: () => clock.nowMs(),
            getReadOperationCount: () => this.admissionStore.getReadOperationCount(),
            transactionTimings: this.dependencies.transactionTimings
        });
        const startedAtMs = clock.nowMs();
        const repairHintEffectId = isALOutboundRepairHintControl(control)
            ? toALOutboundControlRepairHintEffectId(control)
            : undefined;
        const absorbed = repairHintEffectId !== undefined &&
            await phases.withDecisionRead(() => this.isRepairHintHeld(repairHintEffectId));
        const admitted = absorbed
            ? ALOutboundRepairAdmission.ABSORBED_REQUEST
            : await this.admitAuthorizedControl(arrival, control, phases);
        writeALOutboundControlAdmissionDiagnostic(this.dependencies.diagnostics, {
            control: arrival.msg,
            parsed: control,
            admitted,
            pass,
            startedAtMs,
            settledAtMs: clock.nowMs(),
            phases
        });
        return { result: admitted, repairHintEffectId: admitted.kind === 'committed' ? repairHintEffectId : undefined };
    }

    /** Whether the hint row is held in any state: a full admission would find it there and write no other. */
    private async isRepairHintHeld(effectId: string): Promise<boolean> {
        const key = toALOutboundWorkKey(this.admissionStore.namespace, effectId);
        return await this.admissionStore.readWork(key) !== undefined;
    }

    /**
     * A repair authority control is admitted only while its sender holds that authority, on arrival and on each replay;
     * the message's plan that authority reads also names the not-yet-in-sync retry the control's commit writes.
     */
    private async admitAuthorizedControl(
        arrival: Pick<ALOutboundPendingControl, 'msg' | 'source'>,
        control: ALPeerControlMessage,
        phases: ALOutboundControlAdmissionPhases
    ): Promise<ALOutboundControlAdmissionResult> {
        const read = await phases.withAuthorityRead(() => this.readAuthorityMessage(control));
        if (!await phases.withAuthorityRead(() => this.readRepairAuthority(control, read))) {
            return { kind: 'not-handled' };
        }
        return await this.dependencies.controlAdmission.admit({
            msg: arrival.msg,
            source: arrival.source,
            notYetInSyncRetryPolicy: this.toNotYetInSyncRetryPolicy(control, read),
            phases
        });
    }

    /** The message a repair authority control names, read outside its admission; undefined for any other control. */
    private async readAuthorityMessage(
        control: ALPeerControlMessage
    ): Promise<ALOutboundRepairReadDto<TPrepared> | undefined> {
        if (control.type === 'ack' || !isALOutboundRepairAuthorityControl(control) || this.isRelayChildNack(control)) {
            return undefined;
        }
        return await this.admissionStore.readRepairMessage(
            control.payload.msgId,
            this.dependencies.planOutgoingMessage
        );
    }

    private async readRepairAuthority(
        control: ALPeerControlMessage,
        read: ALOutboundRepairReadDto<TPrepared> | undefined
    ): Promise<boolean> {
        if (read === undefined || control.type === 'ack') {
            return true;
        }
        const msg = read.sentSnapshot?.msg;
        if (!msg) {
            return false;
        }
        if (this.isOwnHopRoomSend(msg)) {
            return read.plan !== undefined &&
                isALOutboundOwnHopPeer(read.plan, this.dependencies.hopPeerIds, control.payload.fromPeerId);
        }
        if (!isRoomScopedALMessage(msg)) {
            return true;
        }
        const planned = await this.dependencies.planRepairMessage?.(msg, {
            ...toALOutboundControlRepairHint(control),
            referenceKey: read.storedMessage?.reference.key,
            admittedAudience: read.plan?.admittedAudience,
            admittedConnectionGenerationIds: read.plan?.admittedConnectionGenerationIds,
            recipientScope: read.plan?.recipientScope,
            sessionInvalidation: read.plan?.sessionInvalidation,
            accountView: read.plan?.accountView,
            refusedPeerIds: [],
            completedHopPeerIds: [],
            repair: read.plan?.repairTracking ?? { enabled: false, algo: 'none', maxAttempts: 0 }
        });
        return planned !== undefined && !planned.dropReason && planned.preparedMessages.length > 0;
    }

    /** The peers a charged window retries: a relay's forward row its late children, any other row the peers it owes. */
    private toRetriedPeerIds(
        msg: ALMessage,
        read: ALOutboundRepairReadDto<TPrepared>,
        pending: ALOutboundPendingAckSnapshot
    ): readonly string[] | undefined {
        return this.isRelayForwardRow(msg)
            ? toALOutboundLateChildPeerIds(read, pending)
            : toOwedRetriedPeerIds(read, pending);
    }

    private isRelayForwardRow(msg: ALMessage): boolean {
        return isALOutboundRelayForwardRow(msg.id.senderId, this.dependencies.relayPeerId);
    }

    /**
     * A child's not-yet-in-sync NACK to the relay that forwarded it a copy, told from the NACK alone: the relay's forward
     * row judges it (`isALOutboundRelayChildControl`), so neither the origin's plan nor its repair plan is read for it.
     */
    private isRelayChildNack(control: ALPeerControlMessage): boolean {
        const { relayPeerId } = this.dependencies;
        return control.type === 'nack' && control.payload.reason === 'not-yet-in-sync' &&
            control.payload.toPeerId === relayPeerId &&
            isALOutboundRelayForwardRow(control.payload.originPeerId, relayPeerId);
    }

    /** A room send this composition plans no repair for: only its own hop speaks for it. */
    private isOwnHopRoomSend(msg: ALMessage): boolean {
        return isRoomScopedALMessage(msg) && this.dependencies.planRepairMessage === undefined;
    }

    /**
     * The retry a not-yet-in-sync NACK owes, from the plan its authority read. A relay's forward row, which this retry
     * would re-plan as the relay's own send, re-sends on its receipt schedule instead, so its child's NACK owes none.
     */
    private toNotYetInSyncRetryPolicy(
        control: ALPeerControlMessage,
        read: ALOutboundRepairReadDto<TPrepared> | undefined
    ): ALOutboundNotYetInSyncRetryPolicy | undefined {
        const msg = read?.sentSnapshot?.msg;
        const retry = read?.plan?.retryTracking;
        if (
            control.type !== 'nack' || control.payload.reason !== 'not-yet-in-sync' || !msg || !retry?.enabled ||
            retry.maxAttempts <= 0 || this.isOwnHopRoomSend(msg)
        ) {
            return undefined;
        }
        return {
            maxAttempts: retry.maxAttempts,
            retryDelayMs: Math.max(0, retry.retryDelayMs ?? ALOutboundRepairAdmission.NOT_YET_IN_SYNC_RETRY_DELAY_MS),
            expireAtTimestamp: resolveALMessageExpireAtMs(msg)
        };
    }

    async retryPendingAck(msgId: string): Promise<void> {
        const read = await this.admissionStore.readRepairMessage(msgId, this.dependencies.planOutgoingMessage);
        const pending = read.pendingAck;
        const msg = read.sentSnapshot?.msg;
        const stored = read.storedMessage;
        if (!pending) {
            return;
        }
        if (!msg || stored === undefined) {
            await this.commitOrphanedReceiptCleanup(msgId, read);
            return;
        }
        if (isALOutboundReceiptRowKept(read, pending)) {
            return;
        }
        const messageExpiresAtMs = stored.reference.expiresAtMs;
        if (pending.deadlineAtMs > this.readNowMs()) {
            await this.persistNextAckTimeout({ msg, pending, messageExpiresAtMs }, read);
            return;
        }
        if (isALOutboundReceiptComplete(pending)) {
            await this.commitClearPendingAck(msg, read);
            return;
        }
        const refusal = resolveReceiptRefusal(msg, read, pending);
        if (refusal) {
            await this.commitRefusedReceipt(msg, read, refusal);
            return;
        }
        const held = await this.readFirstAttemptHeld(read, pending);
        const deadline = computeALOutboundAttemptDeadline({ budget: pending, held, nowMs: this.readNowMs() });
        if (deadline.kind === 'exhausted') {
            await this.commitReceiptExhausted(msg, read, pending);
            return;
        }
        await this.commitNextAckWindow({ msg, pending: { ...pending, ...deadline.next }, messageExpiresAtMs }, {
            read,
            retriedPeerIds: deadline.kind === 'retry' ? this.toRetriedPeerIds(msg, read, pending) : undefined
        });
    }

    /** Whether the receipt has charged nothing and every copy of the dispatch that opened it is still queued. */
    private async readFirstAttemptHeld(
        read: ALOutboundRepairReadDto<TPrepared>,
        pending: ALOutboundPendingAckSnapshot
    ): Promise<boolean> {
        if (pending.attempts !== 0 || pending.firstAttempt === null || read.plan === undefined) {
            return false;
        }
        return await readALOutboundSendAttemptHeld(this.admissionStore, {
            ...pending.firstAttempt,
            msgId: pending.msgId,
            preparedMessages: read.plan.preparedMessages
        });
    }

    /** Commits the receipt's next window, `receipt.pending` as the window writes it. */
    private async commitNextAckWindow(
        receipt: ALOutboundRepairAdmission.RetriedReceipt,
        nextWindow: ALOutboundRepairAdmission.NextAckWindow
    ): Promise<void> {
        const status = await this.admissionStore.commitBundle(this.toNextAckWindowBundle(receipt, nextWindow));
        if (status === 'conflict') {
            throw new RetryableConflictError('Outbound ack timeout commit conflict');
        }
    }

    /**
     * A re-plan refused for good, or a receipt that owes nobody but peers that refused it, ends the message under the
     * version its decision read: a same-sender commit since, such as a completing ACK, conflicts and the retry decides
     * again; the commit's success states the refusal once.
     */
    private async commitRefusedReceipt(
        msg: ALMessage,
        read: ALOutboundMessageEndRead,
        refusal: ALOutboundSettlementFact
    ): Promise<void> {
        const status = await this.admissionStore.commitBundle(toALOutboundReadMessageEndBundle(msg, read));
        if (status === 'conflict') {
            throw new RetryableConflictError('Outbound receipt refusal commit conflict');
        }
        if (status === 'committed') {
            this.dependencies.settlements(refusal);
        }
    }

    /**
     * A receipt whose payload or sent row is gone has nothing left to retry. The sent row names the sender whose
     * versions fence the receipt's end, so the end is written only while that row is there; with it gone, nothing is.
     */
    private async commitOrphanedReceiptCleanup(msgId: string, read: ALOutboundMessageEndRead): Promise<void> {
        const senderId = read.storedMessage?.reference.senderId;
        if (senderId === undefined) {
            return;
        }
        const status = await this.admissionStore.commitBundle(toALOutboundEndReceiptBundle(senderId, msgId, read));
        if (status === 'conflict') {
            throw new RetryableConflictError('Expired outbound acknowledgement cleanup commit conflict');
        }
    }

    /** The next window of a receipt, and the repair hint of a charged one whose window retries its peers. */
    private toNextAckWindowBundle(
        receipt: ALOutboundRepairAdmission.RetriedReceipt,
        nextWindow: ALOutboundRepairAdmission.NextAckWindow
    ): ALOutboundCommitBundle<TPrepared> {
        const { msg, pending, messageExpiresAtMs } = receipt;
        const failedPeerIds = nextWindow.retriedPeerIds;
        return {
            senderId: msg.id.senderId,
            ...toALOutboundReadCommitFences({ originPeerId: msg.id.senderId, msgId: msg.id.msgId }, nextWindow.read),
            mutations: [{
                kind: 'set-pending-ack',
                originPeerId: msg.id.senderId,
                snapshot: pending,
                expireAtTimestamp: messageExpiresAtMs
            }],
            durableEffects: [
                this.toAckTimeoutEffect(pending, messageExpiresAtMs),
                ...(failedPeerIds === undefined ? [] : [toAckTimeoutRepairHint<TPrepared>(msg, pending, failedPeerIds)])
            ],
            endedTimeoutEffectIds: [],
            endedSends: []
        };
    }

    private async persistNextAckTimeout(
        receipt: ALOutboundRepairAdmission.RetriedReceipt,
        read: ALOutboundMessageEndRead
    ): Promise<void> {
        const status = await this.admissionStore.commitBundle({
            senderId: receipt.msg.id.senderId,
            ...toALOutboundReadCommitFences(
                { originPeerId: receipt.msg.id.senderId, msgId: receipt.msg.id.msgId },
                read
            ),
            mutations: [],
            durableEffects: [
                this.toAckTimeoutEffect(receipt.pending, receipt.messageExpiresAtMs)
            ],
            endedTimeoutEffectIds: [],
            endedSends: []
        });
        if (status === 'conflict') {
            throw new RetryableConflictError(
                'Outbound ack timeout persistence commit conflict'
            );
        }
    }

    private async commitClearPendingAck(msg: ALMessage, read: ALOutboundMessageEndRead): Promise<void> {
        const status = await this.admissionStore.commitBundle(
            toALOutboundEndReceiptBundle(msg.id.senderId, msg.id.msgId, read)
        );
        if (status === 'conflict') {
            throw new RetryableConflictError(
                'Outbound pending ack clear commit conflict'
            );
        }
    }

    /**
     * The budget ran out: the message ends in the commit whose success states the terminal fact, so the fact
     * is stated once across replays and reloads, and a late ACK is refused as naming an ended message (Q6).
     */
    private async commitReceiptExhausted(
        msg: ALMessage,
        read: ALOutboundMessageEndRead,
        pending: ALOutboundPendingAckSnapshot
    ): Promise<void> {
        const status = await this.admissionStore.commitBundle(toALOutboundReadMessageEndBundle(msg, read));
        if (status === 'conflict') {
            throw new RetryableConflictError('Outbound receipt exhaustion commit conflict');
        }
        if (status === 'committed') {
            this.dependencies.settlements(toALOutboundReceiptExhaustedFact({
                receipt: pending,
                exhaustion: { cause: 'budget' },
                detail: `The receipt ran out of retries after ${pending.attempts} of ${pending.maxAttempts}.`,
                traceId: msg.id.traceId
            }));
        }
    }

    private readNowMs(): number {
        return this.dependencies.clock.nowMs();
    }

    private toAckTimeoutEffect(
        pending: ALOutboundPendingAckSnapshot,
        messageExpiresAtMs: number
    ): ALOutboundDurableEffectWrite<TPrepared> {
        return {
            effectId: toALOutboundAckTimeoutEffectId(pending),
            retryAtMs: pending.deadlineAtMs,
            expireAtTimestamp: messageExpiresAtMs,
            payload: {
                kind: 'ack-timeout',
                msgId: pending.msgId
            }
        };
    }
}

/**
 * The refusal that ends a receipt at its timeout: it owes nobody but peers that refused it, which a control's commit
 * leaves ended but a re-plan that replaced its expected set may leave open (a targeted RTC repair under any mode but
 * `subtree` replaces it with the one peer that asked, which may be one that refused), or else the re-plan refuses the
 * message for good.
 */
function resolveReceiptRefusal<TPrepared>(
    msg: ALMessage,
    read: ALOutboundRepairReadDto<TPrepared>,
    pending: ALOutboundPendingAckSnapshot
): ALOutboundSettlementFact | undefined {
    if (isALOutboundReceiptRefused(pending)) {
        return toALOutboundHopRefusedFact(pending, toALOutboundStandingRefusals(pending), msg.id.traceId);
    }
    return read.plan &&
        resolveALOutboundReplanRefusalSettlement(msg, toALOutboundAdmissionVerdict(read.plan), 'ack-timeout');
}

/** A sender retries every peer its receipt still owes while its re-plan stands; undefined for none. */
function toOwedRetriedPeerIds<TPrepared>(
    read: ALOutboundRepairReadDto<TPrepared>,
    pending: ALOutboundPendingAckSnapshot
): readonly string[] | undefined {
    return read.plan !== undefined && !read.plan.dropReason
        ? toALOutboundReceiptClasses(pending).unconfirmedPeerIds
        : undefined;
}

/** The repair hint a charged window commits for the peers it retries, once per window. */
function toAckTimeoutRepairHint<TPrepared>(
    msg: ALMessage,
    pending: ALOutboundPendingAckSnapshot,
    failedPeerIds: readonly string[]
): ALOutboundDurableEffectWrite<TPrepared> {
    return {
        effectId: toALOutboundEffectId([
            'repair-hint',
            msg.id.msgId,
            'ack-timeout',
            pending.attempts,
            pending.deadlineAtMs
        ]),
        expireAtTimestamp: resolveALMessageExpireAtMs(msg),
        payload: {
            kind: 'repair-hint',
            msgId: msg.id.msgId,
            request: { trigger: 'ack-timeout', failedPeerIds, missingRanges: [] }
        }
    };
}
