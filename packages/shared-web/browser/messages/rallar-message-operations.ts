import type { EdgeOrderArrivals } from '@shared-web/browser/messages/edge-order/edge-order-arrivals.ts';
import type { EdgeOrderSendStreams } from '@shared-web/browser/messages/edge-order/edge-order-send-streams.ts';
import type {
    RallarMessageHandle,
    RallarMessageListener,
    RallarRoomMessageChannelDefinition,
    RallarRtcSendInput,
    RallarTypedMessageChannel,
    RallarTypedMessageChannelDefinition,
    RallarWsSendInput
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessageSelectorInput } from '@shared-web/browser/messages/rallar-message-selectors.ts';
import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import type { ALInboundOrderingCounters } from '@shared/alm/inbound/admission/al-inbound-ordering-counters.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import type { ALOrderedTrackRateLimits } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALOutboundCongestionEpisodes } from '@shared/alm/outbound/congestion/al-outbound-congestion-episodes.ts';
import type { ALOutboundLinkEstimates } from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';
import type { ALOutboundPublicationStageReport } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import type { ALVolatileSessionReport } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';

export interface RallarRtcMessageLane {
    send<T>(input: RallarRtcSendInput<T>): Promise<RallarMessageHandle>;
    onMessage<T = never>(
        selector: RallarMessageSelectorInput,
        listener: RallarMessageListener<T>
    ): RallarUnsubscribe;
}

export interface RallarWsMessageLane {
    send<T>(input: RallarWsSendInput<T>): Promise<RallarMessageHandle>;
    onMessage<T = never>(
        selector: RallarMessageSelectorInput,
        listener: RallarMessageListener<T>
    ): RallarUnsubscribe;
}

/**
 * What the page's edge-ordered channels keep and what they did not hand over. `streams`, `heldMessages`,
 * `evictedStreams`, `sendStreams` and `openSends` are what is kept at the read; the others count since the page
 * loaded, across its connects.
 */
export interface RallarEdgeOrderUsage extends EdgeOrderArrivals.Usage, EdgeOrderSendStreams.Usage {}

/**
 * The volatile ledger beside the matched replies this page's retained deliveries hold, its reply waits in flight,
 * the connect's publication stage: what its live channels hold against the stage's limits and what it settled,
 * the ordering positions the connect's arrivals stated, by status, its congestion episodes: how long each message
 * a carrier deferred waited, across both carriers, cumulative over the connect, what the page's edge-ordered
 * channels keep and gave up, and the figures each hop-ordered track is paced to.
 */
export interface RallarMessagesUsage extends ALVolatileSessionReport {
    readonly repliesHeld: number;
    readonly replyWaitsOpen: number;
    readonly publication: ALOutboundPublicationStageReport;
    /** Cumulative over the connect, across both carriers; counts events, not distinct copies. */
    readonly ordering: ALInboundOrderingCounters;
    readonly congestionEpisodes: ALOutboundCongestionEpisodes.Figures;
    readonly edgeOrder: RallarEdgeOrderUsage;
    /**
     * The rate the connect's sends on one hop-ordered track (one `orderingKey` in one room, or in none) are admitted
     * at: `burst` at once, then `sendsPerSecond`. A send past it ends `rejected`, refused `capacity` with limit
     * `ordered-track-rate`, before any carrier attempt, on every carrier; it can be sent again once the track refills.
     */
    readonly orderedTrackRate: ALOrderedTrackRateLimits;
}

export interface RallarMessagesOperations {
    readonly rtc: RallarRtcMessageLane;
    readonly ws: RallarWsMessageLane;
    channel<T>(
        definition: RallarTypedMessageChannelDefinition
    ): RallarTypedMessageChannel<T>;
    room<T>(
        definition: RallarRoomMessageChannelDefinition
    ): RallarTypedMessageChannel<T>;
    /**
     * Hears each range of a conversation this tab will never hand its app, on either carrier, in its place among the
     * deliveries around it: `docs/rallar-api-reference.md` says what an app does for each reason.
     */
    onOrderingTrackBreak(listener: (skip: ALInboundOrderingSkip) => void): RallarUnsubscribe;
    /** The connected session's `RallarMessagesUsage`. */
    readUsage(): RallarMessagesUsage;
    /**
     * Diagnostic, outside the ALM 1.0 public surface: its shape may change without notice until an adaptive
     * mechanism has passed its benefit gate (D1314). The connected session's link estimates: what this tab measured
     * from the sends it dispatched on the current connect. Receipt latency is kept per receipt mode, keyed over WS
     * by the connection and over RTC by the peer; over WS the server's first answer is timed too; loss and
     * backpressure are kept per carrier. No sample is an absent estimate (`undefined` for a WS mode, the WS first
     * answer and a share, no entry over RTC), never a figure, and a latency or a share with no sample for 60 s is
     * absent again while the counts stay. A resend ends a message's sampling, so a latency above the receipt timeout
     * in force is never sampled: read an estimate's `lastSampleAgeMs` with the retransmitted share. That share is
     * over messages, at most one sample each: a 1 when a receipt wait first resends the message, or a 0 when its
     * receipt completes with no resend before it. No policy reads the estimates, nothing of them is in
     * `readUsage()`, and the page sends none to the server.
     */
    readLinkEstimateDiagnostics(): ALOutboundLinkEstimates.Figures;
}
