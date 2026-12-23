import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import type { ALReceiptMode } from '../../../al-contracts/al-policy.ts';
import { LatestRepository } from '../../../cache/LatestRepository.ts';
import {
    RFC_6298_SMOOTHED_ESTIMATE_GAINS,
    type SmoothedEstimateGains
} from '../../../measurement/smoothed-estimate.ts';
import type { ALDeliveryReceiptExhaustedCause } from '../../delivery/al-delivery-failure.ts';
import type { ALDeliverySettlement } from '../../delivery/al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '../al-outbound-message-runtime.ts';
import {
    decodeALOutboundSendEffectId,
    resolveALOutboundAttemptDispatchKind
} from '../attempt-identity/al-outbound-attempt-identity.ts';
import {
    computeALOutboundLinkTallyAfterFirstAttemptReceipt,
    computeALOutboundLinkTallyAfterFirstSend,
    computeALOutboundLinkTallyAfterReceiptExhaustion,
    computeALOutboundLinkTallyAfterRetransmission,
    toIdleALOutboundLinkCarrierTally,
    type ALOutboundLinkCarrierTally
} from './al-outbound-link-carrier-tally.ts';
import {
    computeALOutboundLinkLatencyAfter,
    isALOutboundLinkLatencyIdle,
    type ALOutboundLinkLatency,
    type ALOutboundLinkLatencySample
} from './al-outbound-link-latency.ts';
import {
    createALOutboundLinkOpenMessage,
    isALOutboundLinkMessageEnd,
    resolveALOutboundLinkNewlyConfirmedPeerIds,
    type ALOutboundLinkOpenMessage
} from './al-outbound-link-open-message.ts';

export const AL_LINK_ESTIMATE_MAX_OPEN_MESSAGES = 1024;

export const AL_LINK_ESTIMATE_MAX_RTC_PATHS = 256;

export const AL_LINK_ESTIMATE_IDLE_AFTER_MS = 60_000;

export const AL_LINK_ESTIMATE_GAINS: SmoothedEstimateGains = RFC_6298_SMOOTHED_ESTIMATE_GAINS;

export namespace ALOutboundLinkEstimates {
    export interface Config {
        /** The messages held between first dispatch and end; past it the oldest opened is let go, unsampled. */
        readonly maxOpenMessages: number;
        /** The RTC paths, one per receipt mode and peer; past it the path sampled longest ago is let go. */
        readonly maxRtcPaths: number;
        /** A latency estimate whose last sample is older reads as no sample. */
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

    /** Counts of messages; `retransmittedShare` is absent until a message gave it a sample. */
    export interface Loss {
        readonly firstAttemptReceipts: number;
        readonly retransmittedMessages: number;
        readonly receiptExhaustedMessages: number;
        readonly retransmittedShare: number | undefined;
    }

    /** Counts of messages; `deferredShare` is absent until a message was first sent. */
    export interface Backpressure {
        readonly firstSends: number;
        readonly deferredFirstSends: number;
        readonly deferredShare: number | undefined;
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
        readonly loss: Loss;
        readonly backpressure: Backpressure;
    }

    export interface Figures {
        readonly rtc: RtcFigures;
        readonly ws: WsFigures;
        readonly openMessages: number;
        /** Latency samples that were negative or not finite: counted, never estimated. */
        readonly unrecordedSamples: number;
    }
}

interface RtcPath {
    readonly mode: ALReceiptMode;
    readonly peerId: string;
    readonly latency: ALOutboundLinkLatency;
}

type Acknowledgement = Extract<ALDeliverySettlement, { kind: 'acknowledgement'; }>;
type AttemptSettled = Extract<ALDeliverySettlement, { kind: 'attempt-settled'; }>;

const RECEIPT_MODES: readonly ALReceiptMode[] = ['hop', 'subtree', 'receiver', 'leader'];

export function toIdleALOutboundLinkEstimateFigures(): ALOutboundLinkEstimates.Figures {
    const idle = toCarrierFigures(toIdleALOutboundLinkCarrierTally());
    return {
        rtc: { receiptLatency: [], ...idle },
        ws: {
            receiptLatency: { hop: undefined, subtree: undefined, receiver: undefined, leader: undefined },
            ...idle
        },
        openMessages: 0,
        unrecordedSamples: 0
    };
}

function toMessageKey(carrier: ALDeliveryCarrier, msgId: string): string {
    return `${carrier}:${msgId}`;
}

function toRtcPathKey(mode: ALReceiptMode, peerId: string): string {
    return `${mode}:${peerId}`;
}

function toCarrierFigures(
    tally: ALOutboundLinkCarrierTally
): Pick<ALOutboundLinkEstimates.RtcFigures, 'loss' | 'backpressure'> {
    return {
        loss: {
            firstAttemptReceipts: tally.firstAttemptReceipts,
            retransmittedMessages: tally.retransmittedMessages,
            receiptExhaustedMessages: tally.receiptExhaustedMessages,
            retransmittedShare: tally.retransmittedShare?.mean
        },
        backpressure: {
            firstSends: tally.firstSends,
            deferredFirstSends: tally.deferredFirstSends,
            deferredShare: tally.deferredShare?.mean
        }
    };
}

function toReceiptLatency(
    latency: ALOutboundLinkLatency,
    atMonotonicMs: number
): ALOutboundLinkEstimates.ReceiptLatency {
    return {
        meanMs: latency.estimate.mean,
        variationMs: latency.estimate.variation,
        sampleCount: latency.estimate.sampleCount,
        lastSampleAgeMs: atMonotonicMs - latency.lastSampleAtMonotonicMs
    };
}

function compareRtcPaths(left: RtcPath, right: RtcPath): number {
    if (left.peerId !== right.peerId) {
        return left.peerId < right.peerId ? -1 : 1;
    }
    return RECEIPT_MODES.indexOf(left.mode) - RECEIPT_MODES.indexOf(right.mode);
}

/**
 * One connect's link estimates, from the settlements and diagnostics its sends already state: per receipt mode the
 * latency of a first send's receipt (over RTC per peer, over WS for the connection), and per carrier the messages a
 * receipt wait resent or gave up on and the first sends the carrier deferred. It reads no clock: its owner passes
 * the monotonic instant of each observation, since the settlements' own `atMs` steps with the server clock.
 */
export class ALOutboundLinkEstimates {
    private readonly config: ALOutboundLinkEstimates.Config;
    private readonly openMessages: LatestRepository<string, ALOutboundLinkOpenMessage>;
    private readonly rtcPaths: LatestRepository<string, RtcPath>;
    private readonly wsLatencyByMode = new Map<ALReceiptMode, ALOutboundLinkLatency>();
    private readonly tallies: Record<ALDeliveryCarrier, ALOutboundLinkCarrierTally> = {
        rtc: toIdleALOutboundLinkCarrierTally(),
        ws: toIdleALOutboundLinkCarrierTally()
    };
    private unrecordedSamples = 0;

    public constructor(config: ALOutboundLinkEstimates.Config) {
        this.config = config;
        this.openMessages = new LatestRepository({ maxEntries: config.maxOpenMessages });
        this.rtcPaths = new LatestRepository({ maxEntries: config.maxRtcPaths });
    }

    /** A carrier's deferral of a message it has not yet sent once marks that message's first send as deferred. */
    public recordDiagnostic(event: ALOutboundRuntimeDiagnosticsEvent): void {
        if (event.kind !== 'congestion' || event.action !== 'defer') {
            return;
        }
        this.openMessages.updateIfPresent(
            toMessageKey(event.carrier, event.msgId),
            (open) => open.firstSentAtMonotonicMs === undefined ? { ...open, deferredBeforeFirstSend: true } : open
        );
    }

    public recordSettlement(settlement: ALDeliverySettlement, atMonotonicMs: number): void {
        switch (settlement.kind) {
            case 'attempt-started':
                this.recordAttemptStarted(settlement.carrier, settlement.msgId, settlement.attemptId);
                break;
            case 'attempt-settled':
                this.recordAttemptSettled(settlement, atMonotonicMs);
                break;
            case 'acknowledgement':
                this.recordAcknowledgement(settlement, atMonotonicMs);
                break;
            case 'receipt-exhausted':
                this.recordReceiptExhausted(settlement.carrier, settlement.msgId, settlement.cause);
                break;
            default:
                break;
        }
        if (isALOutboundLinkMessageEnd(settlement)) {
            this.openMessages.delete(toMessageKey(settlement.carrier, settlement.msgId));
        }
    }

    public readFigures(atMonotonicMs: number): ALOutboundLinkEstimates.Figures {
        const { idleAfterMs } = this.config;
        const readWsLatency = (mode: ALReceiptMode): ALOutboundLinkEstimates.ReceiptLatency | undefined => {
            const latency = this.wsLatencyByMode.get(mode);
            return latency === undefined || isALOutboundLinkLatencyIdle(latency, atMonotonicMs, idleAfterMs)
                ? undefined
                : toReceiptLatency(latency, atMonotonicMs);
        };
        return {
            rtc: {
                receiptLatency: [...this.rtcPaths.values()]
                    .flatMap((held) => held.peek() ?? [])
                    .filter((path) => !isALOutboundLinkLatencyIdle(path.latency, atMonotonicMs, idleAfterMs))
                    .sort(compareRtcPaths)
                    .map(({ mode, peerId, latency }) => ({
                        mode,
                        peerId,
                        ...toReceiptLatency(latency, atMonotonicMs)
                    })),
                ...toCarrierFigures(this.tallies.rtc)
            },
            ws: {
                receiptLatency: {
                    hop: readWsLatency('hop'),
                    subtree: readWsLatency('subtree'),
                    receiver: readWsLatency('receiver'),
                    leader: readWsLatency('leader')
                },
                ...toCarrierFigures(this.tallies.ws)
            },
            openMessages: this.openMessages.size(),
            unrecordedSamples: this.unrecordedSamples
        };
    }

    /**
     * A first dispatch opens the message. An attempt of another identity is a resend, which ends its latency
     * sampling; only a resend a receipt wait made is loss, counted once for the message.
     */
    private recordAttemptStarted(carrier: ALDeliveryCarrier, msgId: string, attemptId: string): void {
        const attemptIdentity = decodeALOutboundSendEffectId(attemptId).right?.attemptIdentity;
        if (attemptIdentity === undefined) {
            return;
        }
        const key = toMessageKey(carrier, msgId);
        const dispatchKind = resolveALOutboundAttemptDispatchKind(attemptIdentity);
        const open = this.openMessages.peek(key);
        if (open === undefined) {
            if (dispatchKind === 'first') {
                this.openMessages.set(key, createALOutboundLinkOpenMessage(attemptIdentity));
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
                this.config.gains
            );
        }
        this.openMessages.set(key, {
            ...open,
            resent: true,
            retransmissionCounted: open.retransmissionCounted || countsRetransmission
        });
    }

    /** The first `sent` of the first dispatch is the instant a receipt is timed from. */
    private recordAttemptSettled(settlement: AttemptSettled, atMonotonicMs: number): void {
        const key = toMessageKey(settlement.carrier, settlement.msgId);
        const open = this.openMessages.peek(key);
        const attemptIdentity = decodeALOutboundSendEffectId(settlement.attemptId).right?.attemptIdentity;
        if (open === undefined || attemptIdentity !== open.firstAttemptIdentity) {
            return;
        }
        if (settlement.outcome === 'sent' && open.firstSentAtMonotonicMs === undefined) {
            this.tallies[settlement.carrier] = computeALOutboundLinkTallyAfterFirstSend(
                this.tallies[settlement.carrier],
                open.deferredBeforeFirstSend,
                this.config.gains
            );
            this.openMessages.set(key, { ...open, firstSentAtMonotonicMs: atMonotonicMs });
            return;
        }
        // A copy may have left before the failure, so a later receipt could answer it and not the send that follows.
        if (settlement.outcome === 'failed' && settlement.submissionAttempted) {
            this.openMessages.set(key, { ...open, resent: true });
        }
    }

    private recordAcknowledgement(acknowledgement: Acknowledgement, atMonotonicMs: number): void {
        const { carrier, mode } = acknowledgement;
        const key = toMessageKey(carrier, acknowledgement.msgId);
        const open = this.openMessages.peek(key);
        if (open === undefined) {
            return;
        }
        const newlyConfirmedPeerIds = resolveALOutboundLinkNewlyConfirmedPeerIds(open, acknowledgement);
        if (newlyConfirmedPeerIds.length === 0) {
            return;
        }
        const countsReceipt = !open.resent && !open.firstAttemptReceiptCounted;
        if (countsReceipt) {
            this.tallies[carrier] = computeALOutboundLinkTallyAfterFirstAttemptReceipt(
                this.tallies[carrier],
                this.config.gains
            );
        }
        this.openMessages.set(key, {
            ...open,
            firstAttemptReceiptCounted: open.firstAttemptReceiptCounted || countsReceipt,
            confirmedPeerIds: [...open.confirmedPeerIds, ...newlyConfirmedPeerIds]
        });
        if (open.resent || open.firstSentAtMonotonicMs === undefined) {
            return;
        }
        const sample = { latencyMs: atMonotonicMs - open.firstSentAtMonotonicMs, atMonotonicMs };
        if (carrier === 'ws') {
            this.recordWsSample(mode, sample);
            return;
        }
        newlyConfirmedPeerIds.forEach((peerId) => this.recordRtcSample({ mode, peerId }, sample));
    }

    private recordReceiptExhausted(
        carrier: ALDeliveryCarrier,
        msgId: string,
        cause: ALDeliveryReceiptExhaustedCause
    ): void {
        if (cause === 'budget' && this.openMessages.has(toMessageKey(carrier, msgId))) {
            this.tallies[carrier] = computeALOutboundLinkTallyAfterReceiptExhaustion(this.tallies[carrier]);
        }
    }

    private recordWsSample(mode: ALReceiptMode, sample: ALOutboundLinkLatencySample): void {
        const after = computeALOutboundLinkLatencyAfter(this.wsLatencyByMode.get(mode), sample, this.config);
        if (after.right === undefined) {
            this.unrecordedSamples += 1;
            return;
        }
        this.wsLatencyByMode.set(mode, after.right);
    }

    /** The sampled path becomes the newest, so the path the bound lets go is the one sampled longest ago. */
    private recordRtcSample(path: Pick<RtcPath, 'mode' | 'peerId'>, sample: ALOutboundLinkLatencySample): void {
        const key = toRtcPathKey(path.mode, path.peerId);
        const after = computeALOutboundLinkLatencyAfter(this.rtcPaths.peek(key)?.latency, sample, this.config);
        if (after.right === undefined) {
            this.unrecordedSamples += 1;
            return;
        }
        this.rtcPaths.delete(key);
        this.rtcPaths.set(key, { ...path, latency: after.right });
    }
}
