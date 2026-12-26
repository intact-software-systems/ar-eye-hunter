import type {
    ALOutboundMessageRuntime,
    ALOutboundPreparedSendResult,
    ALOutboundSettledSendResult
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import { isALWorkClaimLost } from '../../alm/work/al-work-claim-leases.ts';
import type { Timers } from '../../resilience/timers.ts';
import { toError } from '../../resilience/to-error.ts';
import type { RtcChildCopy, RtcChildCopyOrder } from './rtc-child-copy-order.ts';

/** How often the channels of the children with held copies are looked at, in memory and once per child. */
const RTC_LATE_CHILD_OPENING_CHECK_MS = 100;

/** How long held copies leave one after the other in one task, about half a frame of a page that draws at 60 Hz. */
const RTC_LATE_CHILD_LEAVING_TASK_MS = 8;

/** How long one run of a copy holds it: below half the lease of its row, so a held row is never renewed. */
const RTC_LATE_CHILD_HOLD_MS = 4_000;

export interface RtcChildCopySend {
    readonly copy: RtcChildCopy;
    /**
     * A relayed copy, or an own one planned while the child's channel was closed: it waits for that channel. Any other
     * answers a closed one at once, which a leg with a fallback carrier counts (D56), and keeps its place meanwhile.
     */
    readonly isAwaited: boolean;
    readonly lifecycle: Pick<ALOutboundMessageRuntime.SendLifecycle, 'signal' | 'expiresAtMs'>;
    /** Whether the copy's stream keeps every frame, so that the copy leaves in its place; else only its newest. */
    readonly isOrdered: () => boolean;
    /** The answer of the authority that denies the copy as it reads now; undefined for an authorized one. */
    readonly readRefusal: () => ALOutboundSettledSendResult | undefined;
    readonly submit: () => Promise<ALOutboundPreparedSendResult>;
}

/** A copy that waits. */
interface RtcHeldChildCopy {
    readonly copy: RtcChildCopy;
    /** Ends its wait; resolves once the copy left or answered that its row runs again. */
    readonly wake: () => Promise<void>;
}

export namespace RtcHeldChildCopies {
    export interface Dependencies {
        readonly order: RtcChildCopyOrder;
        /**
         * The runtime's work clock, in the server time deadlines are stated in: every deadline and every place in the
         * order is read with it. It answers also once the server's time can no longer be told, which ends the session.
         */
        readonly clock: ALOutboundMessageRuntime.Clock;
        /** The device's own, for waiting and for measuring a task: its clock may be far from the server's. */
        readonly timers: Timers;
        readonly isChannelOpen: (peerId: string) => boolean;
    }
}

/**
 * Sends copies of this session to its children, and holds one whose child's channel is closed or whose stream has an
 * earlier unsent copy to that child: its row stays claimed and is neither read nor written while it waits. Once the
 * channel opens the copies leave one after the other, those of a stream in its order, and let the page draw in between;
 * a copy of a newest-value stream runs again, as its row's own checks tell whether a newer one replaced it.
 */
export class RtcHeldChildCopies {
    private readonly dependencies: RtcHeldChildCopies.Dependencies;
    private readonly heldByChildPeerId = new Map<string, Set<RtcHeldChildCopy>>();
    private cancelOpeningCheck: (() => void) | undefined;
    private areCopiesLeaving = false;
    private disposed = false;

    constructor(dependencies: RtcHeldChildCopies.Dependencies) {
        this.dependencies = dependencies;
    }

    async send(send: RtcChildCopySend): Promise<ALOutboundPreparedSendResult> {
        const { clock, isChannelOpen, order } = this.dependencies;
        const refusal = send.readRefusal();
        if (refusal !== undefined && refusal.status !== 'not-ready') {
            return this.settle(send, refusal);
        }
        const nowMs = clock.nowMs();
        if (order.has(send.copy, nowMs)) {
            order.record(send.copy, nowMs);
        }
        if (this.mayLeave(send.copy)) {
            return await this.leave(send, refusal);
        }
        if (send.isOrdered()) {
            order.record(send.copy, nowMs);
        }
        if (!send.isAwaited && !isChannelOpen(send.copy.childPeerId)) {
            return await this.leave(send, refusal);
        }
        return { status: 'queued', settled: this.hold(send) };
    }

    /**
     * Ends the wait of every copy of a message that ended: its row's own checks complete it. The end names no sender,
     * so a message of the same id from another sender gives up its place too; its row runs again and it still leaves.
     */
    removeMessage(msgId: string): void {
        this.dependencies.order.removeMessage(msgId);
        for (const held of [...this.heldByChildPeerId.values()].flatMap((copies) => [...copies])) {
            if (held.copy.msgId === msgId) {
                void held.wake();
            }
        }
        void this.letHeldCopiesLeave();
    }

    /** Wakes every held copy, whose row is then released to run again: the end of its owner is not the message's. */
    dispose(): void {
        this.disposed = true;
        for (const held of [...this.heldByChildPeerId.values()].flatMap((copies) => [...copies])) {
            void held.wake();
        }
    }

    private mayLeave(copy: RtcChildCopy): boolean {
        const { clock, isChannelOpen, order } = this.dependencies;
        const nowMs = clock.nowMs();
        return isChannelOpen(copy.childPeerId) &&
            (!order.has(copy, nowMs) || order.getFirstCopyKeys(copy.childPeerId, nowMs).has(copy.copyKey));
    }

    private async leave(
        send: RtcChildCopySend,
        refusal: ALOutboundSettledSendResult | undefined
    ): Promise<ALOutboundPreparedSendResult> {
        const result = refusal ?? await this.submit(send);
        return result.status === 'queued'
            ? { status: 'queued', settled: result.settled.then((settled) => this.settle(send, settled)) }
            : this.settle(send, result);
    }

    private async submit(send: RtcChildCopySend): Promise<ALOutboundPreparedSendResult> {
        try {
            return await send.submit();
        }
        catch (error) {
            this.dependencies.order.recordFailure(send.copy, this.dependencies.clock.nowMs());
            throw error;
        }
    }

    /**
     * A copy keeps its place until its last result: one that is tried again leaves before its successors. One whose
     * submission fails keeps it for its quick attempts alone, as its row may go on trying until its deadline.
     */
    private settle(send: RtcChildCopySend, result: ALOutboundSettledSendResult): ALOutboundSettledSendResult {
        const { clock, order } = this.dependencies;
        if (result.status === 'failed') {
            order.recordFailure(send.copy, clock.nowMs());
        }
        const runsAgain = result.status === 'not-ready' || result.status === 'failed' ||
            (result.status === 'cancelled' && isALWorkClaimLost(send.lifecycle.signal));
        if (!runsAgain) {
            order.remove(send.copy);
            void this.letHeldCopiesLeave();
        }
        return result;
    }

    private async hold(send: RtcChildCopySend): Promise<ALOutboundSettledSendResult> {
        const endTurn = await this.waitForTurn(send);
        try {
            const result = await this.takeTurn(send);
            endTurn();
            return result.status === 'queued' ? await result.settled : result;
        }
        catch (error) {
            endTurn();
            return toHeldResult('failed', toError(error).message);
        }
    }

    private async takeTurn(send: RtcChildCopySend): Promise<ALOutboundPreparedSendResult> {
        const { clock, isChannelOpen, order } = this.dependencies;
        const { copy, lifecycle } = send;
        if (this.disposed) {
            return toRunAgainResult('The owner of the held copy was disposed');
        }
        if (lifecycle.signal.aborted) {
            return this.settle(send, toHeldResult('cancelled', 'The copy was cancelled while it was held.'));
        }
        if (lifecycle.expiresAtMs !== undefined && lifecycle.expiresAtMs <= clock.nowMs()) {
            return this.settle(send, toHeldResult('expired', 'The message deadline elapsed while its copy was held.'));
        }
        const hasPlace = order.has(copy, clock.nowMs());
        if (!isChannelOpen(copy.childPeerId)) {
            return toRunAgainResult(`The channel to peer ${copy.childPeerId} is closed`);
        }
        if (!hasPlace) {
            return toRunAgainResult(`The copy to peer ${copy.childPeerId} has no place in its stream`);
        }
        if (!this.mayLeave(copy)) {
            return toRunAgainResult(`An earlier copy to peer ${copy.childPeerId} is unsent`);
        }
        return await this.leave(send, send.readRefusal());
    }

    /**
     * Resolves once the copy may leave, its message ended, its deadline passed, or its hold is over, with what states
     * the end of its turn.
     */
    private waitForTurn({ copy, lifecycle }: RtcChildCopySend): Promise<() => void> {
        const { clock, timers } = this.dependencies;
        const { signal, expiresAtMs } = lifecycle;
        const holdMs = Math.min(RTC_LATE_CHILD_HOLD_MS, (expiresAtMs ?? Number.POSITIVE_INFINITY) - clock.nowMs());
        return new Promise((resolve) => {
            const wake = (): Promise<void> => {
                cancelHoldEnd();
                signal.removeEventListener('abort', wake);
                this.removeHeld(held);
                return new Promise((endTurn) => resolve(endTurn));
            };
            const cancelHoldEnd = timers.schedule(() => void wake(), Math.max(0, holdMs));
            const held = { copy, wake };
            signal.addEventListener('abort', wake);
            this.addHeld(held);
        });
    }

    private addHeld(held: RtcHeldChildCopy): void {
        const copies = this.heldByChildPeerId.get(held.copy.childPeerId) ?? new Set<RtcHeldChildCopy>();
        this.heldByChildPeerId.set(held.copy.childPeerId, copies.add(held));
        this.cancelOpeningCheck ??= this.scheduleOpeningCheck();
    }

    private removeHeld(held: RtcHeldChildCopy): void {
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
            void this.letHeldCopiesLeave();
        }, RTC_LATE_CHILD_OPENING_CHECK_MS);
    }

    /** Gives every held copy that may leave its turn, one after the other, a new task after each portion of time. */
    private async letHeldCopiesLeave(): Promise<void> {
        if (this.areCopiesLeaving) {
            return;
        }
        this.areCopiesLeaving = true;
        const { timers } = this.dependencies;
        let taskSinceMs = timers.nowMs();
        try {
            for (let next = this.findNextHeld(); next !== undefined; next = this.findNextHeld()) {
                await next.wake();
                if (timers.nowMs() - taskSinceMs >= RTC_LATE_CHILD_LEAVING_TASK_MS) {
                    await new Promise<void>((resolve) => timers.schedule(resolve, 0));
                    taskSinceMs = timers.nowMs();
                }
            }
        }
        finally {
            this.areCopiesLeaving = false;
        }
    }

    /** The first held copy to a child with an open channel that is next in its stream or has no place in one. */
    private findNextHeld(): RtcHeldChildCopy | undefined {
        const { clock, isChannelOpen, order } = this.dependencies;
        const nowMs = clock.nowMs();
        for (const [childPeerId, copies] of this.heldByChildPeerId) {
            if (isChannelOpen(childPeerId)) {
                const firstCopyKeys = order.getFirstCopyKeys(childPeerId, nowMs);
                const next = [...copies].find(({ copy }) => firstCopyKeys.has(copy.copyKey) || !order.has(copy, nowMs));
                if (next !== undefined) {
                    return next;
                }
            }
        }
        return undefined;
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
