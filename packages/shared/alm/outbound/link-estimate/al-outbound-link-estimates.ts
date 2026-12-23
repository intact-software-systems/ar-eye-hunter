import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import type { ALReceiptMode } from '../../../al-contracts/al-policy.ts';
import { LatestRepository } from '../../../cache/LatestRepository.ts';
import {
    RFC_6298_SMOOTHED_ESTIMATE_GAINS,
    type SmoothedEstimateGains
} from '../../../measurement/smoothed-estimate.ts';
import type { ALDeliverySettlement } from '../../delivery/al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '../al-outbound-message-runtime.ts';
import {
    decodeALOutboundSendEffectId,
    resolveALOutboundAttemptDispatchKind
} from '../attempt-identity/al-outbound-attempt-identity.ts';
import {
    computeALOutboundLinkAgedEstimateAfter,
    computeALOutboundLinkAgedEstimateAgeMs,
    isALOutboundLinkAgedEstimateIdle,
    type ALOutboundLinkAgedEstimate,
    type ALOutboundLinkAgedSample
} from './al-outbound-link-aged-estimate.ts';
import {
    AL_LINK_ESTIMATE_IDLE_CARRIER_TALLY,
    computeALOutboundLinkTallyAfterFirstAttemptCompletion,
    computeALOutboundLinkTallyAfterFirstSend,
    computeALOutboundLinkTallyAfterReceiptExhaustion,
    computeALOutboundLinkTallyAfterRetransmission,
    type ALOutboundLinkCarrierTally
} from './al-outbound-link-carrier-tally.ts';
import {
    computeALOutboundLinkOpenMessageAfterUnsentAttempt,
    createALOutboundLinkOpenMessage,
    isALOutboundLinkMessageEnd,
    isALOutboundLinkOpenMessageAged,
    resolveALOutboundLinkNewlyConfirmedPeerIds,
    type ALOutboundLinkAcknowledgement,
    type ALOutboundLinkAttemptSettled,
    type ALOutboundLinkOpenMessage
} from './al-outbound-link-open-message.ts';

export const AL_LINK_ESTIMATE_MAX_OPEN_MESSAGES = 1024;

/**
 * No settlement ends a message that tracks no receipt, so its age does. Sixty seconds is twice the 30 s a `command`
 * or `notification` channel's message lives by default (`AL_CHANNEL_SEND_DEFAULTS`) and the default freshness bound
 * of a `fresh-until` message (`normalizeALQosPolicy`): by default a message this old has expired on its carrier.
 */
export const AL_LINK_ESTIMATE_OPEN_MESSAGE_MAX_AGE_MS = 60_000;

export const AL_LINK_ESTIMATE_MAX_RTC_PATHS = 256;

export const AL_LINK_ESTIMATE_IDLE_AFTER_MS = 60_000;

export const AL_LINK_ESTIMATE_GAINS: SmoothedEstimateGains = RFC_6298_SMOOTHED_ESTIMATE_GAINS;

export namespace ALOutboundLinkEstimates {
    export interface Config {
        /** The messages held between first dispatch and end; past it the oldest opened is let go and counted. */
        readonly maxOpenMessages: number;
        /** A message opened longer ago is let go, uncounted: its later receipt, resend or exhaustion is not seen. */
        readonly openMessageMaxAgeMs: number;
        /** The RTC paths, one per receipt mode and peer; past it the path sampled longest ago is let go. */
        readonly maxRtcPaths: number;
        /** A latency estimate or a share whose last sample is older reads as no sample. */
        readonly idleAfterMs: number;
        readonly gains: SmoothedEstimateGains;
    }

    /** A receipt latency estimate. One exists only after a sample, and only until its path has been idle. */
    export interface ReceiptLatency {
        readonly meanMs: number;
        readonly variationMs: number;
        readonly sampleCount: number;
        readonly lastSampleAgeMs: number;
    }

    export interface RtcPathReceiptLatency extends ReceiptLatency {
        readonly mode: ALReceiptMode;
        readonly peerId: string;
    }

    /**
     * A smoothed share of messages, from 0 to 1: each message gives it at most one sample, a 1 or a 0. One exists
     * only after a sample, and only until its last sample is older than the idle bound; `sampleCount` counts the
     * samples, so the messages, since it last started.
     */
    export interface Share {
        readonly mean: number;
        readonly sampleCount: number;
        readonly lastSampleAgeMs: number;
    }

    /**
     * Counts of messages, cumulative over the connect. `retransmittedShare` is `undefined` until a message gave it a
     * sample, and again once it is idle; the counts stay.
     */
    export interface Loss {
        /** The messages whose receipt completed with no resend of any kind before it, counted at that completion. */
        readonly firstAttemptCompletions: number;
        /** The messages a receipt wait resent, each counted once, at its first such resend. */
        readonly retransmittedMessages: number;
        /** The messages whose receipt ended `receipt-exhausted` with cause `budget`. */
        readonly receiptExhaustedMessages: number;
        /**
         * The smoothed mean of one sample per message: 1 for each one `retransmittedMessages` counts, 0 for each one
         * `firstAttemptCompletions` counts. A message that is neither gives none: no receipt wait resent it, and
         * its receipt never completed (as a WS `receiver` send the server ends `timed-out`) or completed after
         * another kind of resend or after a first send that failed once its submission began.
         */
        readonly retransmittedShare: Share | undefined;
    }

    /**
     * Counts of messages, cumulative over the connect. `deferredShare` is `undefined` until a message was first
     * sent, and again once it is idle; the counts stay.
     */
    export interface Backpressure {
        readonly firstSends: number;
        readonly deferredFirstSends: number;
        readonly deferredShare: Share | undefined;
    }

    export interface RtcFigures {
        /** One entry per receipt mode and peer that has a sample, by peer and then mode; no entry is no sample. */
        readonly receiptLatency: readonly RtcPathReceiptLatency[];
        readonly loss: Loss;
        readonly backpressure: Backpressure;
    }

    export interface WsFigures {
        /** One estimate per receipt mode for the connection; `undefined` is no sample. */
        readonly receiptLatency: Readonly<Record<ALReceiptMode, ReceiptLatency | undefined>>;
        /**
         * The time from a message's first send to the first acknowledgement of it, whatever that confirms: for a
         * `receiver` or `leader` send the server's first answer, which confirms nobody and ends the sender's
         * first-hop wait. One estimate for the connection in every mode, since it is the same path from the browser
         * to the server and back whatever the mode; `undefined` is no sample.
         */
        readonly firstAnswerLatency: ReceiptLatency | undefined;
        readonly loss: Loss;
        readonly backpressure: Backpressure;
    }

    export interface Figures {
        readonly rtc: RtcFigures;
        readonly ws: WsFigures;
        /** The messages dispatched within the age bound that no settlement has ended, on both carriers. */
        readonly openMessages: number;
        /**
         * The open messages the cap let go. Above 0, a receipt, resend or exhaustion of such a message went unseen,
         * so the loss counts are a lower bound.
         */
        readonly evictedOpenMessages: number;
        /**
         * Latency samples that were negative or not finite: counted, never estimated. It counts refused samples and
         * not acknowledgements: one WS acknowledgement can refuse two, its mode's and the first answer, and one RTC
         * acknowledgement one for each peer it newly confirms.
         */
        readonly unrecordedSamples: number;
    }
}

interface RtcPath {
    readonly mode: ALReceiptMode;
    readonly peerId: string;
    readonly latency: ALOutboundLinkAgedEstimate;
}

/** The instant a figure is read at and the bound past which an estimate reads as no sample. */
interface FigureReading {
    readonly atMonotonicMs: number;
    readonly idleAfterMs: number;
}

type AttemptStarted = Extract<ALDeliverySettlement, { kind: 'attempt-started'; }>;
type ReceiptExhausted = Extract<ALDeliverySettlement, { kind: 'receipt-exhausted'; }>;

const RECEIPT_MODES: readonly ALReceiptMode[] = ['hop', 'subtree', 'receiver', 'leader'];

function toMessageKey(carrier: ALDeliveryCarrier, msgId: string): string {
    return `${carrier}:${msgId}`;
}

function toRtcPathKey(mode: ALReceiptMode, peerId: string): string {
    return `${mode}:${peerId}`;
}

/** Every value the repository holds, read without its clock: none of them expires. */
function getHeldValues<TValue extends object>(repository: LatestRepository<string, TValue>): readonly TValue[] {
    return [...repository.values()].flatMap((held) => held.peek() ?? []);
}

function toShare(
    share: ALOutboundLinkAgedEstimate | undefined,
    reading: FigureReading
): ALOutboundLinkEstimates.Share | undefined {
    return share === undefined || isALOutboundLinkAgedEstimateIdle(share, reading.atMonotonicMs, reading.idleAfterMs)
        ? undefined
        : {
            mean: share.estimate.mean,
            sampleCount: share.estimate.sampleCount,
            lastSampleAgeMs: computeALOutboundLinkAgedEstimateAgeMs(share, reading.atMonotonicMs)
        };
}

function toCarrierFigures(
    tally: ALOutboundLinkCarrierTally,
    reading: FigureReading
): Pick<ALOutboundLinkEstimates.RtcFigures, 'loss' | 'backpressure'> {
    return {
        loss: {
            firstAttemptCompletions: tally.firstAttemptCompletions,
            retransmittedMessages: tally.retransmittedMessages,
            receiptExhaustedMessages: tally.receiptExhaustedMessages,
            retransmittedShare: toShare(tally.retransmittedShare, reading)
        },
        backpressure: {
            firstSends: tally.firstSends,
            deferredFirstSends: tally.deferredFirstSends,
            deferredShare: toShare(tally.deferredShare, reading)
        }
    };
}

function toReceiptLatency(
    latency: ALOutboundLinkAgedEstimate | undefined,
    reading: FigureReading
): ALOutboundLinkEstimates.ReceiptLatency | undefined {
    return latency === undefined ||
            isALOutboundLinkAgedEstimateIdle(latency, reading.atMonotonicMs, reading.idleAfterMs)
        ? undefined
        : {
            meanMs: latency.estimate.mean,
            variationMs: latency.estimate.variation,
            sampleCount: latency.estimate.sampleCount,
            lastSampleAgeMs: computeALOutboundLinkAgedEstimateAgeMs(latency, reading.atMonotonicMs)
        };
}

function toRtcPathReceiptLatency(
    path: RtcPath,
    reading: FigureReading
): readonly ALOutboundLinkEstimates.RtcPathReceiptLatency[] {
    const latency = toReceiptLatency(path.latency, reading);
    return latency === undefined ? [] : [{ mode: path.mode, peerId: path.peerId, ...latency }];
}

function compareRtcPaths(left: RtcPath, right: RtcPath): number {
    if (left.peerId !== right.peerId) {
        return left.peerId < right.peerId ? -1 : 1;
    }
    return RECEIPT_MODES.indexOf(left.mode) - RECEIPT_MODES.indexOf(right.mode);
}

/**
 * One connect's link estimates, from the settlements and diagnostics its carriers' runtimes already state: per
 * receipt mode the latency of a first send's receipt (over RTC per peer, over WS for the connection), over WS the
 * latency of a first send's first answer, and per carrier the messages a receipt wait resent or gave up on and the
 * first sends the carrier deferred. No figure depends on a clock it reads: its owner passes the monotonic instant of
 * each observation and of each read, since the settlements' own `atMs` steps with the server clock. Every instant
 * it is passed is finite, which its owner sees to: a record opened at one that is not would never age.
 */
export class ALOutboundLinkEstimates {
    private readonly config: ALOutboundLinkEstimates.Config;
    private readonly openMessages: LatestRepository<string, ALOutboundLinkOpenMessage>;
    private readonly rtcPaths: LatestRepository<string, RtcPath>;
    private readonly wsLatencyByMode = new Map<ALReceiptMode, ALOutboundLinkAgedEstimate>();
    private wsFirstAnswerLatency: ALOutboundLinkAgedEstimate | undefined = undefined;
    private readonly tallies: Record<ALDeliveryCarrier, ALOutboundLinkCarrierTally> = {
        rtc: AL_LINK_ESTIMATE_IDLE_CARRIER_TALLY,
        ws: AL_LINK_ESTIMATE_IDLE_CARRIER_TALLY
    };
    private evictedOpenMessages = 0;
    private unrecordedSamples = 0;

    public constructor(config: ALOutboundLinkEstimates.Config) {
        this.config = config;
        this.openMessages = new LatestRepository({ maxEntries: config.maxOpenMessages });
        this.rtcPaths = new LatestRepository({ maxEntries: config.maxRtcPaths });
    }

    /** A carrier's deferral of an open message marks it deferred, which its first send reads. */
    public recordDiagnostic(event: ALOutboundRuntimeDiagnosticsEvent): void {
        if (event.kind !== 'congestion' || event.action !== 'defer') {
            return;
        }
        this.openMessages.updateIfPresent(
            toMessageKey(event.carrier, event.msgId),
            (open) => ({ ...open, deferredBeforeFirstSend: true })
        );
    }

    public recordSettlement(settlement: ALDeliverySettlement, atMonotonicMs: number): void {
        this.releaseAgedOpenMessages(atMonotonicMs);
        switch (settlement.kind) {
            case 'attempt-started':
                this.recordAttemptStarted(settlement, atMonotonicMs);
                break;
            case 'attempt-settled':
                this.recordAttemptSettled(settlement, atMonotonicMs);
                break;
            case 'acknowledgement':
                this.recordAcknowledgement(settlement, atMonotonicMs);
                break;
            case 'receipt-exhausted':
                this.recordReceiptExhausted(settlement);
                break;
            default:
                break;
        }
        if (isALOutboundLinkMessageEnd(settlement)) {
            this.openMessages.delete(toMessageKey(settlement.carrier, settlement.msgId));
        }
    }

    public readFigures(atMonotonicMs: number): ALOutboundLinkEstimates.Figures {
        const reading: FigureReading = { atMonotonicMs, idleAfterMs: this.config.idleAfterMs };
        const readWsLatency = (mode: ALReceiptMode) => toReceiptLatency(this.wsLatencyByMode.get(mode), reading);
        return {
            rtc: {
                receiptLatency: [...getHeldValues(this.rtcPaths)]
                    .sort(compareRtcPaths)
                    .flatMap((path) => toRtcPathReceiptLatency(path, reading)),
                ...toCarrierFigures(this.tallies.rtc, reading)
            },
            ws: {
                receiptLatency: {
                    hop: readWsLatency('hop'),
                    subtree: readWsLatency('subtree'),
                    receiver: readWsLatency('receiver'),
                    leader: readWsLatency('leader')
                },
                firstAnswerLatency: toReceiptLatency(this.wsFirstAnswerLatency, reading),
                ...toCarrierFigures(this.tallies.ws, reading)
            },
            openMessages: getHeldValues(this.openMessages)
                .filter((open) => !this.isAged(open, atMonotonicMs))
                .length,
            evictedOpenMessages: this.evictedOpenMessages,
            unrecordedSamples: this.unrecordedSamples
        };
    }

    private isAged(open: ALOutboundLinkOpenMessage, atMonotonicMs: number): boolean {
        return isALOutboundLinkOpenMessageAged(open, atMonotonicMs, this.config.openMessageMaxAgeMs);
    }

    /** The messages are held in the order they opened, so the aged ones are the first held. */
    private releaseAgedOpenMessages(atMonotonicMs: number): void {
        for (const [key, held] of this.openMessages.entriesView()) {
            const open = held.peek();
            if (open !== undefined && !this.isAged(open, atMonotonicMs)) {
                return;
            }
            this.openMessages.delete(key);
        }
    }

    /**
     * The first attempt seen of a message opens it, when its identity is its admission's dispatch. An attempt of
     * another identity on an open message is a resend, which ends its latency sampling; only a resend a receipt wait
     * made is loss, counted once for the message and its one share sample, a 1.
     */
    private recordAttemptStarted(started: AttemptStarted, atMonotonicMs: number): void {
        const attemptIdentity = decodeALOutboundSendEffectId(started.attemptId).right?.attemptIdentity;
        if (attemptIdentity === undefined) {
            return;
        }
        const { carrier } = started;
        const key = toMessageKey(carrier, started.msgId);
        const dispatchKind = resolveALOutboundAttemptDispatchKind(attemptIdentity);
        const open = this.openMessages.peek(key);
        if (open === undefined) {
            if (dispatchKind === 'admission-dispatch') {
                this.openMessage(key, createALOutboundLinkOpenMessage(attemptIdentity, atMonotonicMs));
            }
            return;
        }
        if (attemptIdentity === open.firstAttemptIdentity) {
            return;
        }
        const countsRetransmission = dispatchKind === 'receipt-timeout-resend' && !open.retransmissionCounted;
        if (countsRetransmission) {
            this.tallies[carrier] = computeALOutboundLinkTallyAfterRetransmission(
                this.tallies[carrier],
                atMonotonicMs,
                this.config
            );
        }
        this.openMessages.set(key, {
            ...open,
            resent: true,
            retransmissionCounted: open.retransmissionCounted || countsRetransmission
        });
    }

    /** Past the cap the repository lets the oldest opened go; what then happens to that message is not seen. */
    private openMessage(key: string, open: ALOutboundLinkOpenMessage): void {
        if (this.openMessages.size() >= this.config.maxOpenMessages) {
            this.evictedOpenMessages += 1;
        }
        this.openMessages.set(key, open);
    }

    /** The first `sent` of the first dispatch is the message's first send and the instant a receipt is timed from. */
    private recordAttemptSettled(settlement: ALOutboundLinkAttemptSettled, atMonotonicMs: number): void {
        const { carrier } = settlement;
        const key = toMessageKey(carrier, settlement.msgId);
        const open = this.openMessages.peek(key);
        const attemptIdentity = decodeALOutboundSendEffectId(settlement.attemptId).right?.attemptIdentity;
        if (open === undefined || attemptIdentity !== open.firstAttemptIdentity) {
            return;
        }
        if (settlement.outcome === 'not-ready' || settlement.outcome === 'failed') {
            this.openMessages.set(key, computeALOutboundLinkOpenMessageAfterUnsentAttempt(open, settlement));
            return;
        }
        if (settlement.outcome === 'sent' && open.firstSentAtMonotonicMs === undefined) {
            this.tallies[carrier] = computeALOutboundLinkTallyAfterFirstSend(
                this.tallies[carrier],
                { deferred: open.deferredBeforeFirstSend, atMonotonicMs },
                this.config
            );
            this.openMessages.set(key, { ...open, firstSentAtMonotonicMs: atMonotonicMs });
        }
    }

    /**
     * A receipt that completes with no resend before it is the message's one share sample, a 0; the message that a
     * receipt wait resent gave its 1 at that resend. A receipt of the first send times its path.
     */
    private recordAcknowledgement(acknowledgement: ALOutboundLinkAcknowledgement, atMonotonicMs: number): void {
        const { carrier } = acknowledgement;
        const key = toMessageKey(carrier, acknowledgement.msgId);
        const open = this.openMessages.peek(key);
        if (open === undefined) {
            return;
        }
        const newlyConfirmedPeerIds = resolveALOutboundLinkNewlyConfirmedPeerIds(open, acknowledgement);
        if (acknowledgement.complete && !open.resent) {
            this.tallies[carrier] = computeALOutboundLinkTallyAfterFirstAttemptCompletion(
                this.tallies[carrier],
                atMonotonicMs,
                this.config
            );
        }
        this.openMessages.set(key, {
            ...open,
            answered: true,
            confirmedPeerIds: [...open.confirmedPeerIds, ...newlyConfirmedPeerIds]
        });
        if (open.resent || open.receiptTimingLost || open.firstSentAtMonotonicMs === undefined) {
            return;
        }
        const sample = { value: atMonotonicMs - open.firstSentAtMonotonicMs, atMonotonicMs };
        if (carrier === 'ws') {
            this.recordWsSamples(open, { mode: acknowledgement.mode, newlyConfirmedPeerIds }, sample);
            return;
        }
        const { mode } = acknowledgement;
        newlyConfirmedPeerIds.forEach((peerId) => this.recordRtcSample({ mode, peerId }, sample));
    }

    private recordReceiptExhausted(exhausted: ReceiptExhausted): void {
        const { carrier } = exhausted;
        if (exhausted.cause === 'budget' && this.openMessages.has(toMessageKey(carrier, exhausted.msgId))) {
            this.tallies[carrier] = computeALOutboundLinkTallyAfterReceiptExhaustion(this.tallies[carrier]);
        }
    }

    /**
     * The message's first acknowledgement is the connection's first answer, whatever it confirms; one that confirms
     * someone new is a sample of its mode's receipt as well.
     */
    private recordWsSamples(
        open: ALOutboundLinkOpenMessage,
        receipt: Readonly<{ mode: ALReceiptMode; newlyConfirmedPeerIds: readonly string[]; }>,
        sample: ALOutboundLinkAgedSample
    ): void {
        if (!open.answered) {
            this.wsFirstAnswerLatency = this.acceptLatencySample(this.wsFirstAnswerLatency, sample);
        }
        if (receipt.newlyConfirmedPeerIds.length === 0) {
            return;
        }
        const latency = this.acceptLatencySample(this.wsLatencyByMode.get(receipt.mode), sample);
        if (latency !== undefined) {
            this.wsLatencyByMode.set(receipt.mode, latency);
        }
    }

    /** The sampled path becomes the newest, so the path the bound lets go is the one sampled longest ago. */
    private recordRtcSample(path: Pick<RtcPath, 'mode' | 'peerId'>, sample: ALOutboundLinkAgedSample): void {
        const key = toRtcPathKey(path.mode, path.peerId);
        const before = this.rtcPaths.peek(key)?.latency;
        const latency = this.acceptLatencySample(before, sample);
        if (latency === undefined || latency === before) {
            return;
        }
        this.rtcPaths.delete(key);
        this.rtcPaths.set(key, { ...path, latency });
    }

    /** The latency after the sample; one that is negative or not finite is counted and leaves it as it was. */
    private acceptLatencySample(
        latency: ALOutboundLinkAgedEstimate | undefined,
        sample: ALOutboundLinkAgedSample
    ): ALOutboundLinkAgedEstimate | undefined {
        const after = computeALOutboundLinkAgedEstimateAfter(latency, sample, this.config);
        if (after.right === undefined) {
            this.unrecordedSamples += 1;
            return latency;
        }
        return after.right;
    }
}
