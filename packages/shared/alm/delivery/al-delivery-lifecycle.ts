import type { ALAckMode } from '../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import type {
    ALAckAlgo,
    ALDurabilityAlgo,
    ALReceiptMode,
    ALStoreDurability
} from '../../al-contracts/al-policy.ts';
import type { ALPublicationStageLimit } from '../../al-contracts/publication/al-publication-stage-limits.ts';
import type { ALOrderedTrackRateLimit } from '../outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALStorageUnavailable } from '../storage/al-storage-unavailable.ts';
import type { ALVolatileSessionLimit } from '../volatile-budget/al-volatile-session-budget.ts';
import type { ALDeliveryFailure, ALDeliveryReceiptExhaustion } from './al-delivery-failure.ts';

export type ALDeliveryState =
    | 'submitted'
    | 'staged'
    | 'rejected'
    | 'pending-authority'
    | 'accepted'
    | 'queued'
    | 'transport-accepted'
    | 'acknowledged'
    | 'expired'
    | 'superseded'
    | 'failed'
    | 'cancelled'
    | 'unobservable';

/** Every state, in lifecycle order; the harness decoders and the capability prose derive from it. */
export const AL_DELIVERY_STATES: readonly ALDeliveryState[] = [
    'submitted',
    'staged',
    'rejected',
    'pending-authority',
    'accepted',
    'queued',
    'transport-accepted',
    'acknowledged',
    'expired',
    'superseded',
    'failed',
    'cancelled',
    'unobservable'
];

/** The states a wait for admission resolves on: everything the first verdict can produce, `staged` for a live send. */
export const AL_DELIVERY_ADMITTED_STATES: readonly ALDeliveryState[] = AL_DELIVERY_STATES.filter(
    (state) => state !== 'submitted'
);

/** What one carrier attempt settled to; the seven transport outcomes plus an unroutable or refused admission. */
export type ALDeliveryAttemptOutcome =
    | 'sent'
    | 'not-ready'
    | 'failed'
    | 'no-targets'
    | 'cancelled'
    | 'expired'
    | 'superseded'
    | 'unroutable'
    | 'refused';

export const AL_DELIVERY_UNROUTABLE_REASONS = ['no-route', 'rate-limited', 'circuit-open'] as const;

/** Why a carrier admission found no route: no peer at all, or the sender's own rate limit or open circuit. */
export type ALDeliveryUnroutableReason = typeof AL_DELIVERY_UNROUTABLE_REASONS[number];

export const AL_DELIVERY_REFUSAL_REASONS = [
    'unauthorized',
    'malformed',
    'oversized',
    'unsupported',
    'capacity',
    'no-leader',
    'congested',
    'no-publish-grant'
] as const;

/**
 * `no-leader`: a `group-leader` send whose room has no active leader inside the audience it names (D165).
 * `congested`: the carrier's channel could not take the send and its congestion policy dropped it (D185).
 */
export type ALDeliveryRefusalReason = typeof AL_DELIVERY_REFUSAL_REASONS[number];

export const AL_DELIVERY_SKIPPED_REASONS = [
    'disposed',
    'repair-exhausted',
    'pending-terminated',
    'planner-drop',
    'message-ended'
] as const;

export type ALDeliverySkippedReason = typeof AL_DELIVERY_SKIPPED_REASONS[number];

/**
 * Why a message an RTC leg had admitted was handed to WS (D56); `rate-limited` hands over at admission instead.
 * `track-order`: a later sequence of its ordering track went to WS, so this lower one, still live on RTC, was handed
 * over first, and the WS pair admits the track's sequences in ascending order.
 */
export type ALDeliveryFallbackReason =
    | 'not-ready'
    | 'not-yet-in-sync-exhausted'
    | 'receipt-exhausted'
    | 'track-order';

export type ALDeliveryAdmissionVerdict =
    | Readonly<{ kind: 'admitted'; durable: boolean; queuedAttempts: number; }>
    | Readonly<{ kind: 'duplicate'; }>
    /** A retained admission conflict: the owner replays it; the handle stays `submitted`. */
    | Readonly<{ kind: 'pending'; }>
    | Readonly<{ kind: 'deferred'; reason: 'not-yet-in-sync'; detail: string; }>
    /**
     * `limit` names the session volatile bound (D179), the publication stage limit (D477) or the ordered track's rate
     * (R1) a `capacity` refusal passed; absent on every other refusal.
     */
    | Readonly<{
        kind: 'refused';
        reason: ALDeliveryRefusalReason;
        limit?: ALVolatileSessionLimit | ALPublicationStageLimit | ALOrderedTrackRateLimit;
        detail: string;
    }>
    | Readonly<{
        kind: 'unroutable';
        reason: ALDeliveryUnroutableReason;
        detail: string;
    }>
    | Readonly<{ kind: 'superseded'; detail: string; }>
    | Readonly<{ kind: 'expired'; detail: string; }>
    | Readonly<{ kind: 'skipped'; reason: ALDeliverySkippedReason; detail: string; }>
    /** The durable store could not persist the admission, so it wrote nothing. */
    | (Readonly<{ kind: 'storage-unavailable'; }> & ALStorageUnavailable)
    | Readonly<{ kind: 'failed'; detail: string; }>;

/** What one settlement states, before the outbound runtime stamps the lane that stated it. */
type ALDeliverySettlementStatement =
    | Readonly<{
        kind: 'admission';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        verdict: ALDeliveryAdmissionVerdict;
        /** The receipt the carrier tracks for what it admitted; `none` for a verdict that admitted nothing (R-S3a-4). */
        trackedReceiptAlgo: ALAckAlgo;
    }>
    /** A carrier refused admission and the strategy hands the send to its fallback carrier: evidence, never the verdict. */
    | Readonly<{
        kind: 'carrier-refused';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        reason: ALDeliveryRefusalReason;
        detail: string;
    }>
    /** The strategy handed a message its first carrier admitted to the fallback carrier (D56): evidence, never an end. */
    | Readonly<{
        kind: 'carrier-fallback';
        msgId: string;
        /** The carrier the message left. */
        carrier: ALDeliveryCarrier;
        atMs: number;
        to: ALDeliveryCarrier;
        reason: ALDeliveryFallbackReason;
        detail: string;
    }>
    /** Storage could not hold a durable message and its channel chose `volatile`: evidence, never an end. */
    | Readonly<{
        kind: 'durability-downgrade';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        requested: ALDurabilityAlgo;
        cause: ALStorageUnavailable['cause'];
    }>
    /** The next hops an RTC leg's admission planned its copies to, and the owned children it could not: evidence, never an end. */
    | (Readonly<{ kind: 'hop-acceptance'; msgId: string; carrier: 'rtc'; atMs: number; }> & ALDeliveryHopAcceptance)
    /** The sender's strategy has no carrier left to try after an `unroutable` verdict. */
    | Readonly<{
        kind: 'attempts-exhausted';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        reason: ALDeliveryUnroutableReason;
        detail: string;
    }>
    | Readonly<{
        kind: 'attempt-started';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        attemptId: string;
    }>
    | Readonly<{
        kind: 'attempt-settled';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        attemptId: string;
        outcome: ALDeliveryAttemptOutcome;
        submissionAttempted: boolean;
        detail: string | undefined;
        /**
         * The owner keeps the row and will attempt again; a settled attempt that ends the message says false, as does
         * one whose owner lost the row's claim, which does not end the message.
         */
        willRetry: boolean;
    }>
    | Readonly<{
        kind: 'acknowledgement';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        /** Under `receiver` the peer lists name logical recipients and `complete` is logical completion. */
        mode: ALReceiptMode;
        confirmedHopPeerIds: readonly string[];
        unconfirmedHopPeerIds: readonly string[];
        /** Under `hop` and `subtree` the recipient lists are the hop lists. */
        expectedRecipientPeerIds: readonly string[];
        confirmedRecipientPeerIds: readonly string[];
        unconfirmedRecipientPeerIds: readonly string[];
        /**
         * Expected recipients that refused the message in their own word, in the order admitted. An origin whose receipt
         * row is built from the WS server's receipt control never lists one; the WS server's own facts may.
         */
        refusedRecipientPeerIds: readonly string[];
        /** Expected recipients that answered they are outside the audience: neither confirmed nor unconfirmed. */
        outsideAudienceRecipientPeerIds: readonly string[];
        complete: boolean;
    }>
    /**
     * A receipt ended before every expected peer confirmed: its retry budget ran out, or a hop refused the
     * message for good. Terminal. The peer lists are the receipt row's own -- next hops under `hop` and
     * `subtree`, logical recipients under `receiver` -- so the confirmed progress stays in evidence.
     */
    | (
        & Readonly<{
            kind: 'receipt-exhausted';
            msgId: string;
            carrier: ALDeliveryCarrier;
            atMs: number;
            mode: ALReceiptMode;
            confirmedPeerIds: readonly string[];
            refusedPeerIds: readonly string[];
            unconfirmedPeerIds: readonly string[];
            outsideAudiencePeerIds: readonly string[];
            detail: string;
        }>
        & ALDeliveryReceiptExhaustion
    )
    /** The `not-yet-in-sync` retry budget ran out: a fallback trigger (D56); the receipt budget still ends the message. */
    | Readonly<{
        kind: 'not-yet-in-sync-exhausted';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        detail: string;
    }>
    /** A hop refused the message with an admitted NACK (D50): terminal evidence, and no resend follows it. */
    | Readonly<{
        kind: 'relay-rejected';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        relayRejection: ALDeliveryRelayRejection;
        detail: string;
    }>
    | Readonly<{
        kind: 'expired';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        detail: string;
    }>
    /** A newer message's admission replaced this one; stated from the replacement's commit, never by an attempt. */
    | Readonly<{
        kind: 'superseded';
        msgId: string;
        carrier: ALDeliveryCarrier;
        atMs: number;
        replacementMsgId: string;
        detail: string;
    }>
    | Readonly<{ kind: 'cancelled'; msgId: string; carrier: ALDeliveryCarrier; atMs: number; }>
    /** A live send entered its publication stage: the first verdict, before the stage selects it for admission. */
    | Readonly<{ kind: 'staged'; msgId: string; carrier: ALDeliveryCarrier; atMs: number; }>;

/**
 * A browser relays this to the session's other tabs undecoded: a change of its shape bumps the envelope version in
 * `packages/shared-web/browser/al-runtime/browser-al-session-channel.ts`.
 */
export type ALDeliverySettlement =
    & ALDeliverySettlementStatement
    & Readonly<{
        /**
         * The outbound lane that stated it. Absent on a settlement no lane stated: the browser sender's own
         * admission, refusal and fallback facts, and a cancel the runtime states for its whole lifetime.
         */
        lane?: ALStoreDurability;
        /**
         * The trace of the request whose commit stated it: the message's own, the replacement's on `superseded`, and
         * the admitted control's on a control fact (`acknowledgement`, `relay-rejected`, hop-refused
         * `receipt-exhausted`), which equals the message's in production.
         */
        traceId: string;
    }>;

export type ALDeliverySettlementSink = (settlement: ALDeliverySettlement) => void;

export interface ALDeliveryAttempt {
    readonly attemptId: string;
    readonly carrier: ALDeliveryCarrier;
    readonly startedAtMs: number;
    /** Undefined while the carrier still owns the attempt. */
    readonly settledAtMs: number | undefined;
    readonly outcome: ALDeliveryAttemptOutcome | undefined;
    readonly submissionAttempted: boolean;
    readonly detail: string | undefined;
    /** Undefined on a carrier attempt: only an `unroutable` admission row states a reason. */
    readonly unroutableReason: ALDeliveryUnroutableReason | undefined;
    /** Undefined but on the row of a refused admission the fallback carrier took over. */
    readonly refusalReason: ALDeliveryRefusalReason | undefined;
}

/**
 * What the latest receipt stated. Under `hop` and `subtree` the recipient lists are the hop lists. Under
 * `receiver` the recipient lists count the frozen logical audience, and the hop lists are the local hop
 * view of the origin: the confirmed hops are the next hops whose own completion ACK arrived, and the
 * unconfirmed hops are the remaining next hops the dispatch sent through. A WS origin names no hop.
 */
export interface ALDeliveryReceiptEvidence {
    /** Undefined until a receipt settles; a send that tracks no receipt never has one. */
    readonly receiptMode: ALReceiptMode | undefined;
    readonly confirmedHopPeerIds: readonly string[];
    readonly unconfirmedHopPeerIds: readonly string[];
    readonly expectedRecipientPeerIds: readonly string[];
    readonly confirmedRecipientPeerIds: readonly string[];
    readonly unconfirmedRecipientPeerIds: readonly string[];
    /**
     * The expected recipients that refused the message in their own word, in the order admitted. Always empty for a
     * `ws` origin, whose server's receipt names no refusal.
     */
    readonly refusedRecipientPeerIds: readonly string[];
    /** The expected recipients outside the audience; the expected list is the other four together. */
    readonly outsideAudienceRecipientPeerIds: readonly string[];
}

/**
 * The hop whose admitted NACK refused the message, and the reason it gave (D50); a trusted server may also refuse
 * a message the origin holds no receipt row for (`unauthorized`, `no-leader` for a `group-leader` send whose room
 * has no active leader inside the audience it names, or `held-by-other` for an exclusive send on a resource another
 * session holds), and a trusted server or a peer one whose sender is no longer a member of the roster it was stamped
 * with (`membership-fenced`). A trusted server refuses a volatile best-effort latest-wins publication on a topic whose
 * fanout is `outbox` as `unsupported` (D482), and a publication on a granted topic whose sender holds no effective
 * `publish` grant as `no-publish-grant`, at socket admission or at `route` -- before or after the admitted receipt
 * (D487); an inbox dispatch drops such a message without a NACK, and a pending replay answers the refusal's NACK and
 * starts no receipt. A trusted server relay is not named.
 */
export type ALDeliveryRelayRejection =
    | Readonly<{
        relay: 'trusted-server';
        reason:
            | 'resync-required'
            | 'unauthorized'
            | 'membership-fenced'
            | 'no-leader'
            | 'held-by-other'
            | 'unsupported'
            | 'no-publish-grant';
    }>
    | Readonly<{ relay: 'peer'; peerId: string; reason: 'resync-required' | 'membership-fenced'; }>;

/** The receipt the send's policy asked for, and the weaker one the admitting carrier tracks instead (R-S3a-4). */
export interface ALDeliveryReceiptDowngrade {
    readonly requested: ALAckAlgo;
    readonly tracked: ALAckAlgo;
}

export interface ALDeliveryDurabilityDowngrade {
    readonly requested: ALDurabilityAlgo;
    readonly cause: ALStorageUnavailable['cause'];
}

/**
 * What an RTC leg's fan-out decided per hop at admission, from the plan it committed: lane readiness, not the native
 * send's result. Under a mesh layout every hop is a recipient; under a relayed one a hop also carries the recipients
 * behind it.
 */
export interface ALDeliveryHopAcceptance {
    /** The next hops the plan addressed whose lane was open. */
    readonly acceptedPeerIds: readonly string[];
    /** The owned children whose lane was not open. */
    readonly refusedPeerIds: readonly string[];
}

/** The one hand-over of an admitted message to its fallback carrier; after it the left carrier's receipt facts move nothing. */
export interface ALDeliveryCarrierFallback {
    readonly from: ALDeliveryCarrier;
    readonly to: ALDeliveryCarrier;
    readonly reason: ALDeliveryFallbackReason;
    readonly atMs: number;
    readonly detail: string;
}

export interface ALDeliveryEvidence extends ALDeliveryReceiptEvidence {
    readonly submittedAtMs: number;
    /** Undefined until an `admitted` or `duplicate` verdict. */
    readonly admittedAtMs: number | undefined;
    /** Undefined until an `admitted` verdict: a duplicate states nothing about the durability of the original. */
    readonly admittedDurable: boolean | undefined;
    readonly attempts: readonly ALDeliveryAttempt[];
    /**
     * Undefined unless a hop refused the message. A receipt-tracked send (`receiptAlgo !== 'none'`) then reads
     * `rejected`; a receipt-less one keeps its terminal `transport-accepted`, and this field is the only sign of
     * the refusal (R-S2c-ii-5a).
     */
    readonly relayRejection: ALDeliveryRelayRejection | undefined;
    /** Undefined unless the admitting carrier tracks a weaker receipt than the send's policy asked for. */
    readonly receiptDowngrade: ALDeliveryReceiptDowngrade | undefined;
    /** Undefined unless storage could not hold a durable send and its channel sent it without storage. */
    readonly durabilityDowngrade: ALDeliveryDurabilityDowngrade | undefined;
    /** Undefined unless the strategy handed the admitted message to its fallback carrier (D56). */
    readonly carrierFallback: ALDeliveryCarrierFallback | undefined;
    /** Undefined until an RTC leg's admission states the hops its fan-out planned; a leg refused before it states none. */
    readonly rtcHopAcceptance: ALDeliveryHopAcceptance | undefined;
    readonly failure: ALDeliveryFailure | undefined;
    /** The detail of the settlement that made the state terminal; undefined before that. */
    readonly reason: string | undefined;
}

export interface ALDeliveryLifecycle {
    readonly msgId: string;
    readonly typeId: string;
    readonly ackMode: ALAckMode;
    /**
     * The receipt the send's effective policy tracks, replaced at admission by the one the carrier tracks
     * (R-S3a-4); `none` makes `transport-accepted` terminal.
     */
    readonly receiptAlgo: ALAckAlgo;
    /** Undefined only for a message without a deadline; every browser send carries one. */
    readonly expiresAtMs: number | undefined;
    readonly state: ALDeliveryState;
    readonly evidence: ALDeliveryEvidence;
    /** Settlements that arrived after a terminal state; they never reopen it. */
    readonly lateSettlementCount: number;
}

export interface CreateInitialALDeliveryLifecycleInput {
    readonly msgId: string;
    readonly typeId: string;
    readonly ackMode: ALAckMode;
    readonly receiptAlgo: ALAckAlgo;
    readonly expiresAtMs: number | undefined;
    readonly submittedAtMs: number;
}

const AL_DELIVERY_TERMINAL_STATES: readonly ALDeliveryState[] = [
    'rejected',
    'acknowledged',
    'expired',
    'superseded',
    'failed',
    'cancelled',
    'unobservable'
];

export function createInitialALDeliveryLifecycle(
    input: CreateInitialALDeliveryLifecycleInput
): ALDeliveryLifecycle {
    return {
        msgId: input.msgId,
        typeId: input.typeId,
        ackMode: input.ackMode,
        receiptAlgo: input.receiptAlgo,
        expiresAtMs: input.expiresAtMs,
        state: 'submitted',
        evidence: {
            submittedAtMs: input.submittedAtMs,
            admittedAtMs: undefined,
            admittedDurable: undefined,
            attempts: [],
            receiptMode: undefined,
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: [],
            confirmedRecipientPeerIds: [],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            relayRejection: undefined,
            receiptDowngrade: undefined,
            durabilityDowngrade: undefined,
            carrierFallback: undefined,
            rtcHopAcceptance: undefined,
            failure: undefined,
            reason: undefined
        },
        lateSettlementCount: 0
    };
}

/**
 * `transport-accepted` is terminal only for a best-effort send (`ackMode === 'none'`).
 * For a caller that knows only the wire mode; it approximates the handle, whose `receiptAlgo` a `qos.ack`
 * override or the admitting carrier's tracked receipt can move away from the wire mode.
 */
export function isALDeliveryTerminalState(state: ALDeliveryState, ackMode: ALAckMode): boolean {
    return isTerminalDeliveryState(state, ackMode !== 'none');
}

export function isALDeliveryTerminal(lifecycle: ALDeliveryLifecycle): boolean {
    return isTerminalDeliveryState(lifecycle.state, lifecycle.receiptAlgo !== 'none');
}

function isTerminalDeliveryState(state: ALDeliveryState, tracksReceipt: boolean): boolean {
    return AL_DELIVERY_TERMINAL_STATES.includes(state) || (state === 'transport-accepted' && !tracksReceipt);
}

export function isALDeliveryAdmitted(lifecycle: ALDeliveryLifecycle): boolean {
    return lifecycle.state === 'accepted' || lifecycle.state === 'queued' ||
        lifecycle.state === 'transport-accepted' || lifecycle.state === 'acknowledged';
}

/**
 * True when the outbox may now hold a row worth draining for this message: a freshly admitted
 * durable verdict, a duplicate of an original presumed present, or a retained admission conflict
 * awaiting replay. A non-durable `admitted` verdict wrote its rows to the volatile pair, whose owner
 * the commit already woke.
 */
export function hasALDeliveryDurableWork(verdict: ALDeliveryAdmissionVerdict): boolean {
    return (verdict.kind === 'admitted' && verdict.durable) || verdict.kind === 'duplicate' ||
        verdict.kind === 'pending';
}
