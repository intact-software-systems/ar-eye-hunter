import { LatestRepository } from '../../../cache/LatestRepository.ts';
import { DEFAULT_AL_REPOSITORY_TTL_MS } from '../../ALStoreRetention.ts';
import type { ALWorkAttemptResult } from '../../work/al-work-loop.ts';
import type { ALOutboundEffectSnapshot } from '../admission/al-outbound-admission-store.ts';

/** What a `cancel` call decided: a message the owner never saw still moves the set and returns `cancelled`. */
export type ALOutboundCancelOutcome = 'cancelled' | 'already-cancelled';

/** What a `handOver` call decided: only the first call for a message not already ended hands it over. */
export type ALOutboundHandOverOutcome = 'handed-over' | 'already-ended';

/** Why the page ended a message: it cancelled it, or handed it to another carrier's owner. */
export type ALOutboundEndedReason = 'cancelled' | 'handed-over';

/** One message's live transport controller, shared by its concurrent attempts, and how many hold it open. */
interface ALOutboundLiveSendControl {
    readonly controller: AbortController;
    liveAttempts: number;
}

export namespace ALOutboundSendControls {
    export interface Input {
        /** The owner's clock, which ages every ended message. */
        readonly nowMs: () => number;
    }
}

/**
 * The transport signals of one outbound owner, shared by every store lane it routes to: `cancel` must
 * reach a message whichever lane admitted it, and disposal must abort every live attempt.
 */
export class ALOutboundSendControls {
    private readonly input: ALOutboundSendControls.Input;
    private readonly sendAbortController = new AbortController();
    /**
     * Held for the durable lane's row retention (`DEFAULT_AL_REPOSITORY_TTL_MS`): the page's own guard, which spans
     * every lane and covers the time until the lane's end lands, as a commit or as a retained `end-message` row. A
     * read forgets the id it finds expired; an accept sweeps every expired id, as often as the repository's eviction
     * rate allows.
     */
    private readonly cancelledMsgIds = new LatestRepository<string, true>({ ttlMs: DEFAULT_AL_REPOSITORY_TTL_MS });
    /** Held as cancellations are: another carrier's owner took these messages (D56). */
    private readonly handedOverMsgIds = new LatestRepository<string, true>({ ttlMs: DEFAULT_AL_REPOSITORY_TTL_MS });
    /**
     * Held as hand-overs are: each handed-over message's sends this page completed without handing them to a carrier,
     * whose rows read as settled as a sent one's. Its hand-over's end reads them (`computeALOutboundHandOverHolders`).
     */
    private readonly unsentHandedOverSendIds = new LatestRepository<string, ReadonlySet<string>>({
        ttlMs: DEFAULT_AL_REPOSITORY_TTL_MS
    });
    private readonly liveMessageSendControllers = new Map<string, ALOutboundLiveSendControl>();

    constructor(input: ALOutboundSendControls.Input) {
        this.input = input;
    }

    /** Aborts with the owner, so an aborted signal is exactly a disposed owner. */
    get signal(): AbortSignal {
        return this.sendAbortController.signal;
    }

    /** Remembers the id for the row retention and aborts a live attempt; the caller states the settlement. */
    cancel(msgId: string): ALOutboundCancelOutcome {
        const nowMs = this.input.nowMs();
        if (this.cancelledMsgIds.readAt(msgId, nowMs) !== undefined) {
            return 'already-cancelled';
        }
        this.cancelledMsgIds.acceptAt({ key: msgId, value: true, nowEpochMs: nowMs });
        this.liveMessageSendControllers.get(msgId)?.controller.abort();
        return 'cancelled';
    }

    /**
     * Remembers the id for the row retention and aborts a live attempt, as `cancel` does, but the caller
     * states nothing: the message is not cancelled, another carrier took it (D56).
     */
    handOver(msgId: string): ALOutboundHandOverOutcome {
        if (this.isEnded(msgId)) {
            return 'already-ended';
        }
        this.handedOverMsgIds.acceptAt({ key: msgId, value: true, nowEpochMs: this.input.nowMs() });
        this.liveMessageSendControllers.get(msgId)?.controller.abort();
        return 'handed-over';
    }

    /** A cancelled or handed-over message: every later effect of it completes without sending. */
    isEnded(msgId: string): boolean {
        return this.readEndedReason(msgId) !== undefined;
    }

    /** Names why later work is skipped without changing the retained control state. */
    readEndedReason(msgId: string): ALOutboundEndedReason | undefined {
        const nowMs = this.input.nowMs();
        if (this.cancelledMsgIds.readAt(msgId, nowMs) !== undefined) {
            return 'cancelled';
        }
        return this.handedOverMsgIds.readAt(msgId, nowMs) === undefined ? undefined : 'handed-over';
    }

    /**
     * An effect of an ended message this page's claim completes without running it. A send of a handed-over message on
     * its first counted attempt is recorded unsent: no carrier of this page was ever handed it.
     */
    recordEndedBeforeEffect<TPrepared>(effect: ALOutboundEffectSnapshot<TPrepared>): void {
        const { payload } = effect;
        if (payload.kind !== 'send-prepared' || effect.attempts !== 1) {
            return;
        }
        const msgId = payload.message.msgId;
        if (this.readEndedReason(msgId) !== 'handed-over') {
            return;
        }
        const nowMs = this.input.nowMs();
        const unsent = this.unsentHandedOverSendIds.readAt(msgId, nowMs) ?? new Set<string>();
        this.unsentHandedOverSendIds.acceptAt({
            key: msgId,
            value: new Set([...unsent, effect.effectId]),
            nowEpochMs: nowMs
        });
    }

    readUnsentHandedOverSendIds(msgId: string): ReadonlySet<string> {
        return this.unsentHandedOverSendIds.readAt(msgId, this.input.nowMs()) ?? new Set();
    }

    /**
     * One controller per message, shared by concurrent attempts on it -- the RTC owner commits one
     * `send-prepared` row per next-hop peer, and `cancel` must abort all of them together.
     */
    acquire(msgId: string): AbortSignal {
        const live = this.liveMessageSendControllers.get(msgId);
        if (live) {
            live.liveAttempts += 1;
            return live.controller.signal;
        }
        const controller = new AbortController();
        this.liveMessageSendControllers.set(msgId, { controller, liveAttempts: 1 });
        return controller.signal;
    }

    /** A retained attempt keeps its message controller open until the transport truly settles it. */
    releaseWhenSettled(msgId: string, result: ALWorkAttemptResult): void {
        if (result.status !== 'retained') {
            this.release(msgId);
            return;
        }
        const release = () => this.release(msgId);
        void result.settled.then(release, release);
    }

    release(msgId: string): void {
        const live = this.liveMessageSendControllers.get(msgId);
        if (!live) {
            return;
        }
        live.liveAttempts -= 1;
        if (live.liveAttempts <= 0) {
            this.liveMessageSendControllers.delete(msgId);
        }
    }

    /**
     * Aborts every live message controller, then the owner-wide signal. Disposal ends local transport
     * work as cancellation does, but states no `cancelled` fact of its own: each interrupted attempt
     * still terminates through its own `attempt-settled cancelled`.
     */
    dispose(): void {
        for (const live of this.liveMessageSendControllers.values()) {
            live.controller.abort();
        }
        this.sendAbortController.abort();
    }
}
