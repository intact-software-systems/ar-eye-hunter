import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { decodeALControlMessage } from '../../../al-contracts/al-control.ts';
import { computeALMessageEnvelopeBytes } from '../../../al-contracts/al-message-resource-limits.ts';
import { resolveALMessageEffectiveExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { toALMessageCreatedAtMs } from '../../../al-contracts/expiry/to-al-message-created-at-ms.ts';
import { isALDirectLiveValue } from '../../../al-contracts/publication/is-al-direct-live-value.ts';
import { LatestRepository } from '../../../cache/LatestRepository.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY, retryAfterAttempt } from '../../../queuebox/ResourceInboxRetryPolicy.ts';
import type { Timers } from '../../../resilience/timers.ts';
import { toError } from '../../../resilience/to-error.ts';
import type { ALDeliveryAdmissionVerdict } from '../../delivery/al-delivery-lifecycle.ts';
import { toLiveStreamKey } from '../../inbound/live-value/al-newest-live-values.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '../../volatile-budget/al-volatile-session-budget.ts';
import {
    AL_SUBMISSION_NOT_READY_RETRY_MS,
    type ALOutboundDispatchPlan,
    type ALOutboundEnqueueResult,
    type ALOutboundMessageRuntime,
    type ALOutboundPreparedSendResult,
    type ALOutboundSettledSendResult,
    type ALOutboundSettlementEmitter
} from '../al-outbound-message-runtime.ts';
import { controlTargetMsgId, type ALOutboundControlSource } from '../compute-al-outbound-control-admission.ts';
import { toALOutboundAdmissionVerdict } from '../compute-al-outbound-dispatch.ts';
import type { ALOutboundControlAdmissionResult } from '../control/read-al-outbound-recipient-proof.ts';
import {
    isALOutboundRelayRejectionReason,
    toALOutboundRelayRejectedFact
} from '../control/resolve-al-outbound-relay-rejection.ts';
import { computeALOutboundDefaultExpiresAtMs } from '../to-al-outbound-message.ts';

/** A copy of a value to one neighbour that no channel took yet. */
interface UnsentCopy<TPrepared> {
    /** The stream and the neighbour: one copy waits per key. */
    readonly key: string;
    readonly prepared: TPrepared;
    readonly message: ALMessage;
    readonly bytes: number;
    readonly plannedAtMs: number;
    readonly expiresAtMs: number;
    /** Aborts once the copy ends unsent. */
    readonly ending: AbortController;
    /** How many offers its channel failed on; a channel that is not ready yet did not fail. */
    failedOffers: number;
    /** What ended the copy before its channel took it. */
    endedBy: ALOutboundSettledSendResult | undefined;
    /** Set while the copy waits to be offered again; unset while its channel has it. */
    cancelRetry: (() => void) | undefined;
}

/** What orders two values of a stream: when each was made, then the order they were given to this page in. */
interface OfferedValue {
    readonly createdAtMs: number;
    readonly sendOrder: number;
}

/** Past it the stream offered first is forgotten, and a late older value of it could then leave. */
const MAX_STREAMS = 4_096;
const NEWER_VALUE_DETAIL = 'A newer value of its stream took its place before it was sent.';
const NEWER_VALUE = toUnsentResult('superseded', NEWER_VALUE_DETAIL);
const ENDED_MESSAGE = toUnsentResult('cancelled', 'Its message or its page ended before it was sent.');
const TOO_MANY_UNSENT = toUnsentResult('failed', 'The page holds too many values its channels did not take.');

export namespace ALOutboundLiveValues {
    /** What a page's carrier names to send its live values itself. */
    export interface Carrier<TPrepared> {
        readonly timers: Timers;
        /** The neighbour a copy goes to. */
        toHopPeerId(prepared: TPrepared): string;
    }

    /** How a batch plans its live values and enqueues its other messages. */
    export interface Batch<TPrepared> {
        readonly planLiveValue: (msg: ALMessage) => ALOutboundDispatchPlan<TPrepared>;
        readonly enqueueOthers: (others: readonly ALMessage[]) => Promise<readonly ALOutboundEnqueueResult[]>;
    }

    export interface Dependencies<TPrepared>
        extends
            Carrier<TPrepared>,
            Pick<
                ALOutboundMessageRuntime.Dependencies<TPrepared>,
                'clock' | 'random' | 'sendPreparedMessage' | 'signAdmittedMessage'
            > {
        readonly settlements: ALOutboundSettlementEmitter;
        /** Whether the page cancelled the message or handed it to another carrier. */
        readonly isEnded: (msgId: string) => boolean;
    }
}

/**
 * Sends each live value as it comes, a page's own and one it passes on: it goes through no store and no lane, so it
 * waits for no other message. While a neighbour's channel is full, closed or still opening, the newest value of each
 * stream waits for that neighbour, in memory: a newer one takes its place, and it ends at its deadline.
 */
export class ALOutboundLiveValues<TPrepared> {
    private readonly dependencies: ALOutboundLiveValues.Dependencies<TPrepared>;
    private readonly unsentCopies = new Map<string, UnsentCopy<TPrepared>>();
    /** The page's own values it took, until their deadline: one given again is not sent twice, and a server may refuse one. */
    private readonly ownMsgIds = new LatestRepository<string, true>({
        maxEntries: AL_VOLATILE_SESSION_LIMITS.maxAdmissions
    });
    /** The newest value offered of each stream, until its deadline. */
    private readonly newestOffered = new LatestRepository<string, OfferedValue>({ maxEntries: MAX_STREAMS });
    private sendCount = 0;
    private unsentBytes = 0;
    private disposed = false;

    constructor(dependencies: ALOutboundLiveValues.Dependencies<TPrepared>) {
        this.dependencies = dependencies;
    }

    /** Sends a value of the page itself; the same one given again is a duplicate unless it was not taken. */
    async sendOwn(
        msg: ALMessage,
        readPlan: () => ALOutboundDispatchPlan<TPrepared>
    ): Promise<ALOutboundEnqueueResult> {
        const { msgId } = msg.id;
        if (this.isOwn(msgId)) {
            return toResult(msg, { kind: 'duplicate' }, undefined);
        }
        this.ownMsgIds.acceptAt({
            key: msgId,
            value: true,
            nowEpochMs: this.dependencies.clock.nowMs(),
            expireAtEpochMs: toExpiresAtMs(msg)
        });
        const result = await this.send(msg, readPlan);
        if (result.verdict.kind !== 'admitted') {
            this.ownMsgIds.delete(msgId);
        }
        return result;
    }

    /** Sends the live values of a batch and gives the rest to `enqueueOthers`; results keep input order. */
    async sendOwnAmong(
        msgs: readonly ALMessage[],
        { planLiveValue, enqueueOthers }: ALOutboundLiveValues.Batch<TPrepared>
    ): Promise<readonly ALOutboundEnqueueResult[]> {
        const sending = Promise.all(
            msgs.filter(isALDirectLiveValue).map(async (msg) => await this.sendOwn(msg, () => planLiveValue(msg)))
        );
        const others = msgs.filter((msg) => !isALDirectLiveValue(msg));
        const queued = (others.length === 0 ? [] : await enqueueOthers(others)).values();
        const sent = (await sending).values();
        return msgs.map((msg) => (isALDirectLiveValue(msg) ? sent : queued).next().value!);
    }

    /** Answers once each copy was offered to its channel. */
    async send(
        msg: ALMessage,
        readPlan: () => ALOutboundDispatchPlan<TPrepared>
    ): Promise<ALOutboundEnqueueResult> {
        this.sendCount += 1;
        try {
            return await this.sendPlanned(msg, readPlan(), this.sendCount);
        }
        catch (caught) {
            return toResult(msg, { kind: 'failed', detail: toError(caught).message }, undefined);
        }
    }

    private async sendPlanned(
        msg: ALMessage,
        plan: ALOutboundDispatchPlan<TPrepared>,
        sendOrder: number
    ): Promise<ALOutboundEnqueueResult> {
        const refusal = toPlanRefusal(plan);
        if (refusal !== undefined) {
            return toResult(msg, refusal, plan);
        }
        const signed = await this.dependencies.signAdmittedMessage?.(plan.msg);
        if (signed?.left !== undefined) {
            return toResult(msg, { kind: 'refused', reason: 'unsupported', detail: signed.left }, undefined);
        }
        if (this.disposed) {
            return toResult(msg, { kind: 'skipped', reason: 'disposed', detail: 'The page closed.' }, undefined);
        }
        const message = signed?.right ?? plan.msg;
        const size = computeALMessageEnvelopeBytes(message);
        if (size.left !== undefined) {
            return toResult(message, { kind: 'failed', detail: size.left.message }, undefined);
        }
        if (!this.acceptAsNewest(message, sendOrder)) {
            return toResult(message, { kind: 'superseded', detail: NEWER_VALUE_DETAIL }, plan);
        }
        const copies = this.dependencies.isEnded(message.id.msgId) ? [] : this.toCopies(message, size.right!, plan);
        await Promise.all(copies.map(async (copy) => await this.take(copy)));
        const queuedAttempts = copies.filter((copy) => this.unsentCopies.get(copy.key) === copy).length;
        return toResult(message, { kind: 'admitted', durable: false, queuedAttempts }, plan);
    }

    /** `false` for a value made, or of the same millisecond and given, before one of its stream that was offered already. */
    private acceptAsNewest(message: ALMessage, sendOrder: number): boolean {
        const key = toLiveStreamKey(message);
        const nowEpochMs = this.dependencies.clock.nowMs();
        const createdAtMs = toALMessageCreatedAtMs(message);
        const newest = this.newestOffered.readAt(key, nowEpochMs);
        if (
            newest !== undefined && (createdAtMs < newest.createdAtMs ||
                (createdAtMs === newest.createdAtMs && sendOrder < newest.sendOrder))
        ) {
            return false;
        }
        this.newestOffered.acceptAt({
            key,
            value: { createdAtMs, sendOrder },
            nowEpochMs,
            expireAtEpochMs: toExpiresAtMs(message)
        });
        return true;
    }

    /** Ends the copies of a value that still wait; `false` for a message that is no live value of this page. */
    endMessage(msgId: string): boolean {
        for (const copy of [...this.unsentCopies.values()]) {
            if (copy.message.id.msgId === msgId) {
                this.endUnsent(copy, ENDED_MESSAGE);
            }
        }
        return this.isOwn(msgId);
    }

    /**
     * Answers a control about one of the page's own values in memory; `undefined` for any other control. The trusted
     * server's refusal of the value is stated. Nothing else changes: a live value has no receipt and is never repaired.
     */
    acceptControl(control: ALMessage, source: ALOutboundControlSource): ALOutboundControlAdmissionResult | undefined {
        const decoded = decodeALControlMessage(control).right;
        if (decoded === undefined || !this.isOwn(controlTargetMsgId(decoded))) {
            return undefined;
        }
        if (
            source !== 'trusted-server' || decoded.type !== 'nack' ||
            !isALOutboundRelayRejectionReason(decoded.payload.reason)
        ) {
            return { kind: 'not-handled' };
        }
        const rejection = { relay: 'trusted-server', reason: decoded.payload.reason } as const;
        this.dependencies.settlements(
            toALOutboundRelayRejectedFact(decoded.payload.msgId, control.id.traceId, rejection)
        );
        return { kind: 'committed' };
    }

    dispose(): void {
        this.disposed = true;
        [...this.unsentCopies.values()].forEach((copy) => this.endUnsent(copy, ENDED_MESSAGE));
    }

    private toCopies(
        message: ALMessage,
        bytes: number,
        plan: ALOutboundDispatchPlan<TPrepared>
    ): readonly UnsentCopy<TPrepared>[] {
        const plannedAtMs = this.dependencies.clock.nowMs();
        const expiresAtMs = toExpiresAtMs(message);
        return plan.preparedMessages.map((prepared) => ({
            key: JSON.stringify([toLiveStreamKey(message), this.dependencies.toHopPeerId(prepared)]),
            prepared,
            message,
            bytes,
            plannedAtMs,
            expiresAtMs,
            ending: new AbortController(),
            failedOffers: 0,
            endedBy: undefined,
            cancelRetry: undefined
        }));
    }

    private async take(copy: UnsentCopy<TPrepared>): Promise<void> {
        const waiting = this.unsentCopies.get(copy.key);
        if (waiting !== undefined) {
            this.endUnsent(waiting, NEWER_VALUE);
        }
        this.unsentCopies.set(copy.key, copy);
        this.unsentBytes += copy.bytes;
        this.endOldestPastLimits();
        await this.offer(copy);
    }

    private endOldestPastLimits(): void {
        const { maxAdmissions, maxBytes } = AL_VOLATILE_SESSION_LIMITS;
        for (const oldest of this.unsentCopies.values()) {
            if (this.unsentCopies.size <= maxAdmissions && this.unsentBytes <= maxBytes) {
                return;
            }
            this.endUnsent(oldest, TOO_MANY_UNSENT);
        }
    }

    private async offer(copy: UnsentCopy<TPrepared>): Promise<void> {
        if (copy.expiresAtMs <= this.dependencies.clock.nowMs()) {
            this.remove(copy);
            this.stateExpired(copy);
            return;
        }
        this.dependencies.settlements({
            kind: 'attempt-started',
            ...toSettlementIdentity(copy),
            attemptId: toAttemptId(copy)
        });
        const result = await this.submit(copy);
        if (result.status === 'queued') {
            void result.settled
                .catch((caught) => toUnsentResult('failed', toError(caught).message))
                .then((settled) => this.settleOffer(copy, settled));
            return;
        }
        this.settleOffer(copy, result);
    }

    private async submit(copy: UnsentCopy<TPrepared>): Promise<ALOutboundPreparedSendResult> {
        try {
            return await this.dependencies.sendPreparedMessage(copy.prepared, 'immediate', {
                canonicalMessage: copy.message,
                sentPositions: null,
                signal: copy.ending.signal,
                expiresAtMs: copy.expiresAtMs,
                plannedAtMs: copy.plannedAtMs,
                getLeaseUntilMs: () => Infinity
            });
        }
        catch (caught) {
            return toUnsentResult('failed', toError(caught).message);
        }
    }

    /** A copy its channel did not take is offered again until a newer one takes its place or it expires. */
    private settleOffer(copy: UnsentCopy<TPrepared>, result: ALOutboundSettledSendResult): void {
        if (copy.endedBy !== undefined) {
            this.stateAttempt(copy, result.status === 'sent' ? result : copy.endedBy, false);
            return;
        }
        const retryDelayMs = this.nextRetryDelayMs(copy, result);
        this.stateAttempt(copy, result, retryDelayMs !== null);
        if (retryDelayMs !== null) {
            const leftMs = Math.max(0, copy.expiresAtMs - this.dependencies.clock.nowMs());
            copy.cancelRetry = this.dependencies.timers.schedule(async () => {
                copy.cancelRetry = undefined;
                await this.offer(copy);
            }, Math.min(retryDelayMs, leftMs));
            return;
        }
        this.remove(copy);
        if (result.status === 'expired') {
            this.stateExpired(copy);
        }
    }

    /** The short wait of a channel that is not ready, or the lane's growing one after each failure; `null` ends the copy. */
    private nextRetryDelayMs(copy: UnsentCopy<TPrepared>, result: ALOutboundSettledSendResult): number | null {
        if (result.status === 'not-ready') {
            return result.retryAfterMs ?? AL_SUBMISSION_NOT_READY_RETRY_MS;
        }
        if (result.status !== 'failed') {
            return null;
        }
        copy.failedOffers += 1;
        return retryAfterAttempt(DEFAULT_RESOURCE_INBOX_RETRY_POLICY, copy.failedOffers, this.dependencies.random())
            .delayMs;
    }

    /** A copy its channel has states its end with the channel's answer. */
    private endUnsent(copy: UnsentCopy<TPrepared>, endedBy: ALOutboundSettledSendResult): void {
        this.remove(copy);
        copy.endedBy = endedBy;
        copy.ending.abort();
        if (copy.cancelRetry !== undefined) {
            copy.cancelRetry();
            this.stateAttempt(copy, endedBy, false);
        }
    }

    private isOwn(msgId: string): boolean {
        return this.ownMsgIds.readAt(msgId, this.dependencies.clock.nowMs()) !== undefined;
    }

    private remove(copy: UnsentCopy<TPrepared>): void {
        this.unsentCopies.delete(copy.key);
        this.unsentBytes -= copy.bytes;
    }

    private stateAttempt(
        copy: UnsentCopy<TPrepared>,
        result: ALOutboundSettledSendResult,
        willRetry: boolean
    ): void {
        this.dependencies.settlements({
            kind: 'attempt-settled',
            ...toSettlementIdentity(copy),
            attemptId: toAttemptId(copy),
            outcome: result.status,
            submissionAttempted: result.submissionAttempted,
            detail: result.reason,
            willRetry
        });
    }

    private stateExpired(copy: UnsentCopy<TPrepared>): void {
        this.dependencies.settlements({
            kind: 'expired',
            ...toSettlementIdentity(copy),
            detail: 'The message deadline passed before its carrier took it.'
        });
    }
}

function toExpiresAtMs(msg: ALMessage): number {
    return resolveALMessageEffectiveExpireAtMs(msg) ?? computeALOutboundDefaultExpiresAtMs(msg);
}

function toUnsentResult(
    status: ALOutboundSettledSendResult['status'],
    reason: string
): ALOutboundSettledSendResult {
    return { status, submissionAttempted: false, reason };
}

function toPlanRefusal<TPrepared>(plan: ALOutboundDispatchPlan<TPrepared>): ALDeliveryAdmissionVerdict | undefined {
    if (plan.dropReason !== undefined) {
        return toALOutboundAdmissionVerdict(plan);
    }
    const detail = `No outbound transport route for message ${plan.msg.id.msgId}`;
    return plan.preparedMessages.length > 0 ? undefined : { kind: 'unroutable', reason: 'no-route', detail };
}

function toResult<TPrepared>(
    message: ALMessage,
    verdict: ALDeliveryAdmissionVerdict,
    plan: ALOutboundDispatchPlan<TPrepared> | undefined
): ALOutboundEnqueueResult {
    return {
        verdict,
        message,
        entries: [],
        reason: 'detail' in verdict ? verdict.detail : undefined,
        trackedReceiptAlgo: 'none',
        hopAcceptance: plan?.hopAcceptance
    };
}

function toSettlementIdentity<TPrepared>(
    { message }: UnsentCopy<TPrepared>
): Pick<ALMessage['id'], 'msgId' | 'traceId'> {
    return { msgId: message.id.msgId, traceId: message.id.traceId };
}

function toAttemptId<TPrepared>({ key, message }: UnsentCopy<TPrepared>): string {
    return `live:${message.id.msgId}:${key}`;
}
