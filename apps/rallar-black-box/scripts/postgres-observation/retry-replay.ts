import type { QRtcSignalingMessage } from '../../../../packages/shared/webrtc/qrtc-signaling-contracts.ts';

import {
    computeRetryHoldMs,
    isRetryReplayTarget,
    type RetryReplayHold,
    type RetryReplayReport
} from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/retry-replay-report.ts';

interface InitialOffer {
    readonly fromId: string;
    readonly toId: string;
    readonly offerId: string;
    readonly generation: number;
}

// One page can offer several peers. Select at most one route, only when its answer arrives.
// Generations approximate creation time. The trace must verify the actual lifetime afterwards.
export class RetryReplay {
    private readonly mode: RetryReplayReport['mode'];
    // A null route already received its first answer and is ineligible for selection.
    private readonly offers = new Map<string, InitialOffer | null>();
    private target?: InitialOffer;
    private retryId?: string;
    private report: RetryReplayReport | null = null;

    constructor(mode: RetryReplayReport['mode']) {
        this.mode = mode;
    }

    beforeSend(payload: QRtcSignalingMessage): Promise<void> | undefined {
        if (payload.signalType !== 'Offer') {
            return;
        }
        const { fromId, toId, offerId, connectionGeneration } = payload;
        const { target, report } = this;
        if (!target || !report) {
            if (!this.offers.has(toId)) {
                this.offers.set(toId, { fromId, toId, offerId, generation: connectionGeneration });
            }
            return;
        }
        if (
            this.retryId !== undefined || target.toId !== toId || target.fromId !== fromId ||
            offerId === target.offerId || connectionGeneration <= target.generation
        ) {
            return;
        }
        this.retryId = offerId;
        report.retryOfferGeneration = connectionGeneration;
        return holdRetry(report, 'offer').then((hold) => {
            report.retryOfferHold = hold;
        });
    }

    beforeReceipt(signal: QRtcSignalingMessage): Promise<boolean> | boolean {
        if (signal.signalType !== 'Answer') {
            return false;
        }
        const { fromId, toId, offerId, connectionGeneration } = signal;
        const { target, report } = this;
        if (!target || !report) {
            const offer = this.offers.get(fromId);
            if (!offer || offer.fromId !== toId || offer.offerId !== offerId) {
                return false;
            }
            this.offers.set(fromId, null);
            const now = Date.now();
            if (!isRetryReplayTarget(offer.generation, connectionGeneration, now)) {
                return false;
            }
            this.target = offer;
            this.offers.clear();
            this.report = {
                mode: this.mode,
                firstOfferGeneration: offer.generation,
                firstAnswerGeneration: connectionGeneration,
                suppressedAtEpochMs: now,
                retryOfferGeneration: null,
                retryAnswerGeneration: null,
                retryOfferHold: null,
                retryAnswerHold: null
            };
            return true;
        }
        if (
            report.retryAnswerGeneration !== null || offerId !== this.retryId ||
            target.fromId !== toId || target.toId !== fromId
        ) {
            return false;
        }
        report.retryAnswerGeneration = connectionGeneration;
        return holdRetry(report, 'answer').then((hold) => {
            report.retryAnswerHold = hold;
            return false;
        });
    }

    snapshot(): RetryReplayReport | null {
        return this.report && { ...this.report };
    }
}

async function holdRetry(report: RetryReplayReport, stage: 'offer' | 'answer'): Promise<RetryReplayHold> {
    const startedAtEpochMs = Date.now();
    const requestedMs = computeRetryHoldMs({
        mode: report.mode,
        firstAnswerGeneration: report.firstAnswerGeneration,
        stage,
        startedAtEpochMs
    });
    const start = performance.now();
    if (requestedMs) {
        await new Promise((resolve) => setTimeout(resolve, requestedMs));
    }
    const heldMs = requestedMs ? performance.now() - start : 0;
    return { startedAtEpochMs, releasedAtEpochMs: Date.now(), requestedMs, heldMs };
}
