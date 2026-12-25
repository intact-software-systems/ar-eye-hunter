import {
    computeALOutboundLinkAgedEstimateAfter,
    type ALOutboundLinkAgedEstimate,
    type ALOutboundLinkAgedEstimateConfig,
    type ALOutboundLinkAgedSample
} from './al-outbound-link-aged-estimate.ts';

/**
 * One carrier's loss and backpressure counts, each a count of messages, and the two smoothed shares. A message gives
 * a share at most one sample: `deferredShare` at its first send, 1 when the carrier deferred it and 0 when not;
 * `retransmittedShare` a 1 when a receipt wait first resends it, or a 0 when its receipt completes with no resend
 * before it. A share goes idle as a latency does.
 */
export interface ALOutboundLinkCarrierTally {
    readonly firstAttemptCompletions: number;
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

/** What a carrier's tally is before any message: every count 0 and no share sample. */
export const AL_LINK_ESTIMATE_IDLE_CARRIER_TALLY: ALOutboundLinkCarrierTally = {
    firstAttemptCompletions: 0,
    retransmittedMessages: 0,
    receiptExhaustedMessages: 0,
    retransmittedShare: undefined,
    firstSends: 0,
    deferredFirstSends: 0,
    deferredShare: undefined
};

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

/** The tally after a message's receipt completed with no resend before it: the share's 0 sample. */
export function computeALOutboundLinkTallyAfterFirstAttemptCompletion(
    tally: ALOutboundLinkCarrierTally,
    atMonotonicMs: number,
    config: ALOutboundLinkAgedEstimateConfig
): ALOutboundLinkCarrierTally {
    return {
        ...tally,
        firstAttemptCompletions: tally.firstAttemptCompletions + 1,
        retransmittedShare: computeShareAfter(tally.retransmittedShare, toShareSample(false, atMonotonicMs), config)
    };
}

/** The tally after a receipt wait first resent a message: the share's 1 sample. */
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
