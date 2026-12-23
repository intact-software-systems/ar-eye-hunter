import {
    computeSmoothedEstimateAfter,
    type SmoothedEstimate,
    type SmoothedEstimateGains
} from '../../../measurement/smoothed-estimate.ts';

/**
 * One carrier's loss and backpressure counts, each a count of messages, and the two smoothed shares: a share's
 * sample is 1 for a message the count names and 0 for one it does not.
 */
export interface ALOutboundLinkCarrierTally {
    readonly firstAttemptReceipts: number;
    readonly retransmittedMessages: number;
    readonly receiptExhaustedMessages: number;
    readonly retransmittedShare: SmoothedEstimate | undefined;
    readonly firstSends: number;
    readonly deferredFirstSends: number;
    readonly deferredShare: SmoothedEstimate | undefined;
}

export function toIdleALOutboundLinkCarrierTally(): ALOutboundLinkCarrierTally {
    return {
        firstAttemptReceipts: 0,
        retransmittedMessages: 0,
        receiptExhaustedMessages: 0,
        retransmittedShare: undefined,
        firstSends: 0,
        deferredFirstSends: 0,
        deferredShare: undefined
    };
}

export function computeALOutboundLinkTallyAfterFirstSend(
    tally: ALOutboundLinkCarrierTally,
    deferred: boolean,
    gains: SmoothedEstimateGains
): ALOutboundLinkCarrierTally {
    return {
        ...tally,
        firstSends: tally.firstSends + 1,
        deferredFirstSends: tally.deferredFirstSends + (deferred ? 1 : 0),
        deferredShare: computeShareAfter(tally.deferredShare, deferred, gains)
    };
}

export function computeALOutboundLinkTallyAfterFirstAttemptReceipt(
    tally: ALOutboundLinkCarrierTally,
    gains: SmoothedEstimateGains
): ALOutboundLinkCarrierTally {
    return {
        ...tally,
        firstAttemptReceipts: tally.firstAttemptReceipts + 1,
        retransmittedShare: computeShareAfter(tally.retransmittedShare, false, gains)
    };
}

export function computeALOutboundLinkTallyAfterRetransmission(
    tally: ALOutboundLinkCarrierTally,
    gains: SmoothedEstimateGains
): ALOutboundLinkCarrierTally {
    return {
        ...tally,
        retransmittedMessages: tally.retransmittedMessages + 1,
        retransmittedShare: computeShareAfter(tally.retransmittedShare, true, gains)
    };
}

export function computeALOutboundLinkTallyAfterReceiptExhaustion(
    tally: ALOutboundLinkCarrierTally
): ALOutboundLinkCarrierTally {
    return { ...tally, receiptExhaustedMessages: tally.receiptExhaustedMessages + 1 };
}

/** A share's sample is 0 or 1, which the estimate never refuses, so the share before it is never the answer. */
function computeShareAfter(
    share: SmoothedEstimate | undefined,
    counted: boolean,
    gains: SmoothedEstimateGains
): SmoothedEstimate | undefined {
    return computeSmoothedEstimateAfter(share, counted ? 1 : 0, gains).right ?? share;
}
