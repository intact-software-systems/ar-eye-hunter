import type { ALOutboundLinkEstimates } from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';

import type { AlmSevereLinkEstimateReading } from './alm-severe-run-evidence.ts';

/** The link estimates of the run's pages, as its file holds them. */
export interface AlmSevereLinkEstimates {
    /** What the product means by each figure, and its unit. */
    readonly meaning: Readonly<Record<string, string>>;
    readonly readings: readonly AlmSevereLinkEstimateRecord[];
}

export interface AlmSevereLinkEstimateRecord extends Omit<AlmSevereLinkEstimateReading, 'answer'> {
    readonly answer:
        | Readonly<{ kind: 'read'; figures: AlmSevereLinkEstimateFigures; }>
        | Exclude<AlmSevereLinkEstimateReading['answer'], { kind: 'read'; }>;
}

/** The product's own figures, with its `undefined`, which a JSON file would leave out, written `no-sample`. */
export interface AlmSevereLinkEstimateFigures extends Omit<ALOutboundLinkEstimates.Figures, 'rtc' | 'ws'> {
    readonly rtc: Omit<ALOutboundLinkEstimates.RtcFigures, 'loss' | 'backpressure'> & AlmSevereLinkTallies;
    readonly ws:
        & AlmSevereLinkTallies
        & Readonly<{
            receiptLatency: Readonly<
                Record<
                    keyof ALOutboundLinkEstimates.WsFigures['receiptLatency'],
                    ALOutboundLinkEstimates.ReceiptLatency | 'no-sample'
                >
            >;
            firstAnswerLatency: ALOutboundLinkEstimates.ReceiptLatency | 'no-sample';
        }>;
}

interface AlmSevereLinkTallies {
    readonly loss:
        & Omit<ALOutboundLinkEstimates.Loss, 'retransmittedShare'>
        & Readonly<{ retransmittedShare: ALOutboundLinkEstimates.Share | 'no-sample'; }>;
    readonly backpressure:
        & Omit<ALOutboundLinkEstimates.Backpressure, 'deferredShare'>
        & Readonly<{ deferredShare: ALOutboundLinkEstimates.Share | 'no-sample'; }>;
}

const MEANING: Readonly<Record<string, string>> = {
    receiptLatency:
        'From a message\'s first send to a receipt that confirms a peer no earlier one confirmed, per receipt ' +
        'mode: for the connection on ws, per peer on rtc, where no entry is no sample. A peer is named by its session.',
    firstAnswerLatency:
        'On ws, from a message\'s first send to the server\'s first answer to it, whatever that confirms.',
    meanMs:
        'Milliseconds: the smoothed mean, with the gains of RFC 6298. A message that was resent gives no sample, so ' +
        'no latency above the receipt timeout in force is in it.',
    variationMs: 'Milliseconds: the smoothed mean deviation from meanMs.',
    sampleCount:
        'Samples since the estimate last started, whatever the phase: an estimate starts with the connection ' +
        'and not with a phase.',
    lastSampleAgeMs:
        'Milliseconds since the last sample as the page answered. An estimate without one for 60 s reads as ' +
        'no-sample.',
    retransmittedShare:
        'Its mean is a smoothed share of messages from 0 to 1: a 1 for a message a receipt wait resent, ' +
        'a 0 for one whose receipt completed with no resend.',
    deferredShare:
        'Its mean is a smoothed share of messages from 0 to 1: a 1 for a message whose first send the carrier ' +
        'deferred, a 0 for another.',
    counts:
        'firstAttemptCompletions, retransmittedMessages, receiptExhaustedMessages, firstSends and deferredFirstSends ' +
        'count messages since the page last connected, and not since the phase began. evictedOpenMessages and ' +
        'unrecordedSamples are the messages let go and the samples refused since then.',
    openMessages: 'Messages dispatched in the last 60 s that nothing had ended as the page answered.'
};

export function toAlmSevereLinkEstimates(readings: readonly AlmSevereLinkEstimateReading[]): AlmSevereLinkEstimates {
    return {
        meaning: MEANING,
        readings: readings.map(({ answer, ...reading }) => ({
            ...reading,
            answer: answer.kind === 'read' ? { kind: 'read', figures: toStatedFigures(answer.figures) } : answer
        }))
    };
}

function toStatedFigures(figures: ALOutboundLinkEstimates.Figures): AlmSevereLinkEstimateFigures {
    const { rtc, ws } = figures;
    const { hop, subtree, receiver, leader } = ws.receiptLatency;
    return {
        ...figures,
        rtc: { receiptLatency: rtc.receiptLatency, ...toStatedTallies(rtc) },
        ws: {
            receiptLatency: {
                hop: hop ?? 'no-sample',
                subtree: subtree ?? 'no-sample',
                receiver: receiver ?? 'no-sample',
                leader: leader ?? 'no-sample'
            },
            firstAnswerLatency: ws.firstAnswerLatency ?? 'no-sample',
            ...toStatedTallies(ws)
        }
    };
}

function toStatedTallies(
    { loss, backpressure }: Pick<ALOutboundLinkEstimates.RtcFigures, 'loss' | 'backpressure'>
): AlmSevereLinkTallies {
    return {
        loss: { ...loss, retransmittedShare: loss.retransmittedShare ?? 'no-sample' },
        backpressure: { ...backpressure, deferredShare: backpressure.deferredShare ?? 'no-sample' }
    };
}
