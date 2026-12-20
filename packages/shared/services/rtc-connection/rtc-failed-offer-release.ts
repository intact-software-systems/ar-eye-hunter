import type { PeerId } from '../../api/api-config.ts';
import { FailureBackoff } from '../../resilience/failure-backoff.ts';
import type { Timers } from '../../resilience/timers.ts';

export namespace RtcFailedOfferRelease {
    export interface Input {
        readonly timers: Timers;
        readonly backoff: FailureBackoff.Config;
    }
}

/**
 * When each setup whose offer failed is released. The first release of a peer is immediate; each later one waits
 * until the backoff since the previous release has passed (decision RTC2). The releases spend the peer's attempt
 * budget as before, so the backoff spreads those attempts out and adds none.
 */
export class RtcFailedOfferRelease {
    private readonly input: RtcFailedOfferRelease.Input;
    private readonly backoffByPeerId = new Map<PeerId, FailureBackoff>();
    private readonly cancelWaitingReleaseByPeerId = new Map<PeerId, () => void>();

    constructor(input: RtcFailedOfferRelease.Input) {
        this.input = input;
    }

    /** Runs `release` now or once the peer's backoff has passed; a release already waiting for the peer is kept. */
    startRelease(peerId: PeerId, release: () => void): void {
        if (this.cancelWaitingReleaseByPeerId.has(peerId)) {
            return;
        }
        const backoff = this.getOrCreateBackoff(peerId);
        const nowMs = this.input.timers.nowMs();
        const retryAtMs = backoff.getRetryAtMs(nowMs);
        if (retryAtMs === undefined) {
            backoff.recordFailure(nowMs);
            release();
            return;
        }
        const cancel = this.input.timers.schedule(() => {
            this.cancelWaitingReleaseByPeerId.delete(peerId);
            backoff.recordFailure(this.input.timers.nowMs());
            release();
        }, retryAtMs - nowMs);
        this.cancelWaitingReleaseByPeerId.set(peerId, cancel);
    }

    /** The peer's setup ended another way: its waiting release, if any, is dropped and the backoff kept. */
    stopWaitingRelease(peerId: PeerId): void {
        this.cancelWaitingReleaseByPeerId.get(peerId)?.();
        this.cancelWaitingReleaseByPeerId.delete(peerId);
    }

    /** The peer was established or its attempt budget reset: its next failed offer is released at once. */
    reset(peerId: PeerId): void {
        this.stopWaitingRelease(peerId);
        this.backoffByPeerId.delete(peerId);
    }

    private getOrCreateBackoff(peerId: PeerId): FailureBackoff {
        let backoff = this.backoffByPeerId.get(peerId);
        if (backoff === undefined) {
            backoff = new FailureBackoff(this.input.backoff);
            this.backoffByPeerId.set(peerId, backoff);
        }
        return backoff;
    }
}
