import type { ALOutboundLinkEstimates } from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';

const LOSS = { firstAttemptCompletions: 3, retransmittedMessages: 1, receiptExhaustedMessages: 0 };

/** A page on `ws` that timed one receipt mode and first answers, and has nothing to say of anything else. */
export function toLinkEstimateFigures(): ALOutboundLinkEstimates.Figures {
    return {
        rtc: {
            receiptLatency: [],
            loss: { firstAttemptCompletions: 0, retransmittedMessages: 0, receiptExhaustedMessages: 0, retransmittedShare: undefined },
            backpressure: { firstSends: 0, deferredFirstSends: 0, deferredShare: undefined }
        },
        ws: {
            receiptLatency: {
                hop: undefined,
                subtree: undefined,
                receiver: { meanMs: 41.5, variationMs: 6, sampleCount: 3, lastSampleAgeMs: 900 },
                leader: undefined
            },
            firstAnswerLatency: { meanMs: 12, variationMs: 2, sampleCount: 4, lastSampleAgeMs: 700 },
            loss: { ...LOSS, retransmittedShare: { mean: 0.25, sampleCount: 4, lastSampleAgeMs: 900 } },
            backpressure: { firstSends: 4, deferredFirstSends: 0, deferredShare: undefined }
        },
        openMessages: 1,
        evictedOpenMessages: 0,
        unrecordedSamples: 0
    };
}
