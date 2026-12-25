import type {
    ALOutboundMessageRuntime,
    ALOutboundPreparedSendResult,
    ALOutboundSettledSendResult
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import { isALWorkClaimLost } from '../../alm/work/al-work-claim-leases.ts';
import type { Timers } from '../../resilience/timers.ts';
import { toError } from '../../resilience/to-error.ts';
import type { RtcRelayCopyOrder, RtcRelayedCopy } from './rtc-relay-copy-order.ts';

/** How often the channels of the children with held copies are looked at, in memory and once per child. */
const RTC_RELAY_OPENING_CHECK_MS = 100;

/** How long held copies leave one after the other in one task, about half a frame of a page that draws at 60 Hz. */
const RTC_RELAY_LEAVING_TASK_MS = 8;

/** How long one run of a copy holds it: below half the lease of its row, so a held row is never renewed. */
const RTC_RELAY_HOLD_MS = 4_000;

export interface RtcRelayedCopySend {
    readonly copy: RtcRelayedCopy;
    readonly lifecycle: Pick<ALOutboundMessageRuntime.SendLifecycle, 'signal' | 'expiresAtMs'>;
    /** Whether the copy's stream keeps every frame, so that the copy leaves in its place; else the newest alone counts. */
    readonly isOrdered: () => boolean;
    /** The answer of the authority that denies the copy as it reads now; undefined for an authorized one. */
    readonly readRefusal: () => ALOutboundSettledSendResult | undefined;
    readonly submit: () => Promise<ALOutboundPreparedSendResult>;
}

/** A copy that waits, and the end of its wait. */
interface RtcRelayHeldCopy {
    readonly copy: RtcRelayedCopy;
    readonly wake: () => void;
}

export namespace RtcRelayHeldCopies {
    export interface Dependencies {
        readonly order: RtcRelayCopyOrder;
        readonly timers: Timers;
        readonly isChannelOpen: (peerId: string) => boolean;
    }
}

/**
 * Sends the relayed copies of this session, and holds one whose child's channel is closed or whose stream has an
 * earlier unsent copy to that child: its row stays claimed and is neither read nor written while it waits. Once the channel opens
 * the ordered copies of each stream leave one after the other, and let the page draw in between; a copy of a newest-value stream runs again, as its row's own checks
 * tell whether a newer one replaced it.
 */
export class RtcRelayHeldCopies {
    private readonly dependencies: RtcRelayHeldCopies.Dependencies;
    private readonly heldByChildPeerId = new Map<string, Set<RtcRelayHeldCopy>>();
    private cancelOpeningCheck: (() => void) | undefined;
    /** When the task began in which held copies leave now. */
    private leavingSinceMs = 0;

    constructor(dependencies: RtcRelayHeldCopies.Dependencies) {
        this.dependencies = dependencies;
    }

    async send(send: RtcRelayedCopySend): Promise<ALOutboundPreparedSendResult> {
        const { order, timers } = this.dependencies;
        const refusal = send.readRefusal();
        if (refusal !== undefined && refusal.status !== 'not-ready') {
            return this.settle(send, refusal);
        }
        const nowMs = timers.nowMs();
        if (order.has(send.copy, nowMs)) {
            order.record(send.copy, nowMs);
        }
        if (this.mayLeave(send.copy)) {
            return await this.leave(send, refusal);
        }
        if (send.isOrdered()) {
            order.record(send.copy, nowMs);
        }
        return { status: 'queued', settled: this.hold(send) };
    }

    /** Ends the wait of every copy of a message that ended: its row's own checks complete it. */
    removeMessage(msgId: string): void {
        for (const childPeerId of this.dependencies.order.getChildPeerIds(msgId)) {
            this.dependencies.order.remove({ childPeerId, msgId });
            this.wakeNext(childPeerId);
        }
        for (const held of [...this.heldByChildPeerId.values()].flatMap((copies) => [...copies])) {
            if (held.copy.msgId === msgId) {
                held.wake();
            }
        }
    }

    private mayLeave(copy: RtcRelayedCopy): boolean {
        const { isChannelOpen, order, timers } = this.dependencies;
        const nowMs = timers.nowMs();
        return isChannelOpen(copy.childPeerId) &&
            (!order.has(copy, nowMs) || order.getFirstMsgIds(copy.childPeerId, nowMs).has(copy.msgId));
    }

    private async leave(
        send: RtcRelayedCopySend,
        refusal: ALOutboundSettledSendResult | undefined
    ): Promise<ALOutboundPreparedSendResult> {
        const result = refusal ?? await this.submit(send);
        return result.status === 'queued'
            ? { status: 'queued', settled: result.settled.then((settled) => this.settle(send, settled)) }
            : this.settle(send, result);
    }

    private async submit(send: RtcRelayedCopySend): Promise<ALOutboundPreparedSendResult> {
        try {
            return await send.submit();
        }
        catch (error) {
            this.dependencies.order.recordFailure(send.copy, this.dependencies.timers.nowMs());
            throw error;
        }
    }

    /**
     * A copy keeps its place until its last result: one that is tried again leaves before its successors. One whose
     * submission fails keeps it for its quick attempts alone, as its row may go on trying until its deadline.
     */
    private settle(send: RtcRelayedCopySend, result: ALOutboundSettledSendResult): ALOutboundSettledSendResult {
        const { order, timers } = this.dependencies;
        const { childPeerId } = send.copy;
        if (result.status === 'failed') {
            order.recordFailure(send.copy, timers.nowMs());
        }
        const runsAgain = result.status === 'not-ready' || result.status === 'failed' ||
            (result.status === 'cancelled' && isALWorkClaimLost(send.lifecycle.signal));
        if (!runsAgain) {
            order.remove(send.copy);
            this.wakeNextInTask(childPeerId);
        }
        return result;
    }

    private async hold(send: RtcRelayedCopySend): Promise<ALOutboundSettledSendResult> {
        const { isChannelOpen, order, timers } = this.dependencies;
        const { copy, lifecycle } = send;
        await this.waitForTurn(send);
        if (lifecycle.signal.aborted) {
            return this.settle(send, toHeldResult('cancelled', 'The relayed copy was cancelled while it was held.'));
        }
        if (lifecycle.expiresAtMs !== undefined && lifecycle.expiresAtMs <= timers.nowMs()) {
            return this.settle(send, toHeldResult('expired', 'The message deadline elapsed while its copy was held.'));
        }
        const hasPlace = order.has(copy, timers.nowMs());
        if (!isChannelOpen(copy.childPeerId)) {
            return toRunAgainResult(`The channel to peer ${copy.childPeerId} is closed`);
        }
        if (!hasPlace) {
            return toRunAgainResult(`The copy to peer ${copy.childPeerId} has no place in its stream`);
        }
        if (!this.mayLeave(copy)) {
            return toRunAgainResult(`An earlier copy to peer ${copy.childPeerId} is unsent`);
        }
        try {
            const result = await this.leave(send, send.readRefusal());
            return result.status === 'queued' ? await result.settled : result;
        }
        catch (error) {
            return toHeldResult('failed', toError(error).message);
        }
    }

    /** Resolves once the copy may leave, its message ended, its deadline passed, or its hold is over. */
    private waitForTurn({ copy, lifecycle }: RtcRelayedCopySend): Promise<void> {
        const { timers } = this.dependencies;
        const { signal, expiresAtMs } = lifecycle;
        const holdMs = Math.min(RTC_RELAY_HOLD_MS, (expiresAtMs ?? Number.POSITIVE_INFINITY) - timers.nowMs());
        return new Promise((resolve) => {
            const wake = (): void => {
                cancelHoldEnd();
                signal.removeEventListener('abort', wake);
                this.removeHeld(held);
                resolve();
            };
            const cancelHoldEnd = timers.schedule(wake, Math.max(0, holdMs));
            const held = { copy, wake };
            signal.addEventListener('abort', wake);
            this.addHeld(held);
        });
    }

    private addHeld(held: RtcRelayHeldCopy): void {
        const copies = this.heldByChildPeerId.get(held.copy.childPeerId) ?? new Set<RtcRelayHeldCopy>();
        this.heldByChildPeerId.set(held.copy.childPeerId, copies.add(held));
        this.cancelOpeningCheck ??= this.scheduleOpeningCheck();
    }

    private removeHeld(held: RtcRelayHeldCopy): void {
        const copies = this.heldByChildPeerId.get(held.copy.childPeerId);
        copies?.delete(held);
        if (copies?.size === 0) {
            this.heldByChildPeerId.delete(held.copy.childPeerId);
        }
        if (this.heldByChildPeerId.size === 0) {
            this.cancelOpeningCheck?.();
            this.cancelOpeningCheck = undefined;
        }
    }

    private scheduleOpeningCheck(): () => void {
        return this.dependencies.timers.schedule(() => {
            this.cancelOpeningCheck = this.scheduleOpeningCheck();
            this.leavingSinceMs = this.dependencies.timers.nowMs();
            for (const childPeerId of [...this.heldByChildPeerId.keys()]) {
                this.wakeNext(childPeerId);
            }
        }, RTC_RELAY_OPENING_CHECK_MS);
    }

    /** Wakes the next copies in this task, or in a new one once they left for as long as one task may take. */
    private wakeNextInTask(childPeerId: string): void {
        const { timers } = this.dependencies;
        if (!this.heldByChildPeerId.has(childPeerId)) {
            return;
        }
        if (timers.nowMs() - this.leavingSinceMs < RTC_RELAY_LEAVING_TASK_MS) {
            this.wakeNext(childPeerId);
            return;
        }
        timers.schedule(() => {
            this.leavingSinceMs = timers.nowMs();
            this.wakeNext(childPeerId);
        }, 0);
    }

    /** Wakes the first ordered copy of each of the child's streams, and every one without a place, once its channel is open. */
    private wakeNext(childPeerId: string): void {
        const { isChannelOpen, order, timers } = this.dependencies;
        if (!isChannelOpen(childPeerId)) {
            return;
        }
        const nowMs = timers.nowMs();
        const firstMsgIds = order.getFirstMsgIds(childPeerId, nowMs);
        for (const held of [...this.heldByChildPeerId.get(childPeerId) ?? []]) {
            if (firstMsgIds.has(held.copy.msgId) || !order.has(held.copy, nowMs)) {
                held.wake();
            }
        }
    }
}

/** The row runs at once, so that its own checks judge the copy again. */
function toRunAgainResult(reason: string): ALOutboundSettledSendResult {
    return { ...toHeldResult('not-ready', reason), retryAfterMs: 1 };
}

function toHeldResult(
    status: ALOutboundSettledSendResult['status'],
    reason: string
): ALOutboundSettledSendResult {
    return { status, submissionAttempted: false, reason };
}
