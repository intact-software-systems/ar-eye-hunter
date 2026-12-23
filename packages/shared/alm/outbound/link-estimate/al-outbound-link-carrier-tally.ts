import {
    computeALOutboundLinkAgedEstimateAfter,
    type ALOutboundLinkAgedEstimate,
    type ALOutboundLinkAgedEstimateConfig,
    type ALOutboundLinkAgedSample
} from './al-outbound-link-aged-estimate.ts';

/**
 * One carrier's loss and backpressure counts, each a count of messages, and the two smoothed shares: a share's
 * sample is 1 for a message the count names and 0 for one it does not, and a share goes idle as a latency does.
 */
export interface ALOutboundLinkCarrierTally {
    readonly firstAttemptReceipts: number;
    readonly retransmittedMessages: number;
    readonly receiptExhaustedMessages: number;
    readonly retransmittedShare: ALOutboundLinkAgedEstimate | undefined;
    readonly firstSends: number;
    readonly deferredFirstSends: number;
    readonly deferredShare: ALOutboundLinkAgedEstimate | undefined;
}

/** One message's first send as its carrier took it. */
export interface ALOutboundLinkFirstSend {
    readonly deferred: boolean;
    readonly atMonotonicMs: number;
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
    firstSend: ALOutboundLinkFirstSend,
    config: ALOutboundLinkAgedEstimateConfig
): ALOutboundLinkCarrierTally {
    return {
        ...tally,
        firstSends: tally.firstSends + 1,
        deferredFirstSends: tally.deferredFirstSends + (firstSend.deferred ? 1 : 0),
        deferredShare: computeShareAfter(
            tally.deferredShare,
            toShareSample(firstSend.deferred, firstSend.atMonotonicMs),
            config
        )
    };
}

export function computeALOutboundLinkTallyAfterFirstAttemptReceipt(
    tally: ALOutboundLinkCarrierTally,
    atMonotonicMs: number,
    config: ALOutboundLinkAgedEstimateConfig
): ALOutboundLinkCarrierTally {
    return {
        ...tally,
        firstAttemptReceipts: tally.firstAttemptReceipts + 1,
        retransmittedShare: computeShareAfter(tally.retransmittedShare, toShareSample(false, atMonotonicMs), config)
    };
}

export function computeALOutboundLinkTallyAfterRetransmission(
    tally: ALOutboundLinkCarrierTally,
    atMonotonicMs: number,
    config: ALOutboundLinkAgedEstimateConfig
): ALOutboundLinkCarrierTally {
    return {
        ...tally,
        retransmittedMessages: tally.retransmittedMessages + 1,
        retransmittedShare: computeShareAfter(tally.retransmittedShare, toShareSample(true, atMonotonicMs), config)
    };
}

export function computeALOutboundLinkTallyAfterReceiptExhaustion(
    tally: ALOutboundLinkCarrierTally
): ALOutboundLinkCarrierTally {
    return { ...tally, receiptExhaustedMessages: tally.receiptExhaustedMessages + 1 };
}

/** A share's sample: 1 for a message the share counts, 0 for one it does not. */
function toShareSample(counted: boolean, atMonotonicMs: number): ALOutboundLinkAgedSample {
    return { value: counted ? 1 : 0, atMonotonicMs };
}

/** A sample of 0 or 1 is never refused, so the share before it is never the answer. */
function computeShareAfter(
    share: ALOutboundLinkAgedEstimate | undefined,
    sample: ALOutboundLinkAgedSample,
    config: ALOutboundLinkAgedEstimateConfig
): ALOutboundLinkAgedEstimate | undefined {
    return computeALOutboundLinkAgedEstimateAfter(share, sample, config).right ?? share;
}
