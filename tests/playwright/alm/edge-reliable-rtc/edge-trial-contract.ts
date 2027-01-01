import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundAttemptDispatchKind } from '@shared/alm/outbound/attempt-identity/al-outbound-attempt-identity.ts';

import type { EdgeCacheMissReason } from './ledger/edge-relay-cache.ts';

/**
 * `today` sends with the `receiver` receipt over RTC alone, `today-fallback` over Rallar's default carrier, RTC with the
 * WebSocket as its fallback. `ends-only` is the ledger of the two ends; `ends-and-cache` adds
 * the relay cache, and `ends-and-server` in its place a wait that follows the round trip, a new try after a refusal, and
 * the server for who is still missing. `ends-asking` is `ends-and-server` whose receivers ask the sender for a gap at once
 * and hold every other confirmation longer. `ends-joining` is `ends-and-server` whose relays send the confirmations for
 * one neighbour together. `edge-delivery` and `edge-delivery-fallback` are `today` and `today-fallback` in a product whose
 * own two ends deliver (#1626), switched on.
 */
export const EDGE_TRIAL_ARMS = [
    'today',
    'today-fallback',
    'ends-only',
    'ends-and-cache',
    'ends-and-server',
    'ends-asking',
    'ends-joining',
    'edge-delivery',
    'edge-delivery-fallback'
] as const;

export type EdgeTrialArm = typeof EDGE_TRIAL_ARMS[number];

export function isEdgeDeliveryArm(arm: EdgeTrialArm): boolean {
    return arm === 'edge-delivery' || arm === 'edge-delivery-fallback';
}

/** The frames of the product's own edge delivery: a copy carries one trial message, a confirmation may answer many. */
export const EDGE_DELIVERY_COPY_TYPE_IDS: readonly string[] = ['al.edge.copy', 'al.edge.copy.every-way'];
export const EDGE_DELIVERY_CONFIRMATION_TYPE_IDS: readonly string[] = [
    'al.edge.confirmation',
    'al.edge.confirmation.other-way'
];
export const EDGE_TRIAL_DATA_TYPE_ID = 'edge.trial.data.v1';
export const EDGE_TRIAL_CONFIRMATION_TYPE_ID = 'edge.trial.confirmation.v1';
export const EDGE_TRIAL_CACHE_REQUEST_TYPE_ID = 'edge.trial.cache-request.v1';
export const EDGE_TRIAL_CACHED_TYPE_ID = 'edge.trial.cached.v1';
/** One page's position to one other, as AR Eye Hunter relays it to its director; no arm of the trial carries it. */
export const EDGE_TRIAL_PROBE_TYPE_ID = 'edge.trial.probe.v1';
export const EDGE_TRIAL_GLOBAL = 'edgeTrialPage';
/** Where the trial's own server serves the page. */
export const EDGE_TRIAL_PAGE_PORT = 5_199;
export const EDGE_TRIAL_TTL_MS = 30_000;

export interface EdgeTrialPageInput {
    readonly arm: EdgeTrialArm;
    readonly apiBaseUrl: string;
    readonly pageName: string;
    readonly roomId: string;
    readonly createsRoom: boolean;
    readonly ackDelayMs: number;
    /** A confirmation still under way after this is dropped: a resend asks for the next one. */
    readonly confirmationTtlMs: number;
    /** How long the sender's ledger waits before each resend, and after the last one before it gives up. */
    readonly ackTimeoutMs: number;
    readonly maxResends: number;
    /** What the arms `ends-and-server`, `ends-asking` and `ends-joining` add to the two values above; no other arm reads it. */
    readonly repair: EdgeTrialRepairInput;
    /** How long a page waits for a missing position before it asks its neighbour's cache, or in `ends-asking` the sender. */
    readonly gapWaitMs: number;
    /** The share of data and confirmation frames each hop loses on purpose; 0 in every measured run. */
    readonly lossShare: number;
    readonly cacheForgetShare: number;
    /** Notes each layout and link of the page, and each trial frame on its data channels. */
    readonly observesLinks: boolean;
    /** What a copy waits before it asks a full channel again; undefined for the product's own wait. */
    readonly fullChannelRetryMs: number | undefined;
    /** From how many unsent bytes on a channel counts as full; undefined for the product's own limit. */
    readonly channelLimitBytes: number | undefined;
    /** Lets the run hold and close links of the page, and send probes over them. */
    readonly closesLinks: boolean;
}

export interface EdgeTrialRepairInput {
    /** Today's arms alone: how long each copy waits for its receipt, and how often it is resent. Undefined: as shipped. */
    readonly todayReceipt: { readonly timeoutMs: number; readonly maxAttempts: number; } | undefined;
    /** Bounds of the wait that follows the round trip, from `ackTimeoutMs` on. Both as `ackTimeoutMs`: a fixed wait. */
    readonly minWaitMs: number;
    readonly maxWaitMs: number;
    /** Undefined: a refused copy waits like one that was sent. */
    readonly refusedRetryMs: number | undefined;
    /** Undefined: the server gets nothing. */
    readonly handOverAfterMs: number | undefined;
    /** Undefined: a copy goes again as long as resends are left. In a run recorded before the option it is missing. */
    readonly lastTryAfterMs: number | undefined;
    /** Of the arm `ends-joining` alone: the product's check of a full channel sees what the joining holds. */
    readonly joiningCountsHeld: boolean;
    /** Of the arm `ends-asking` alone. */
    readonly asking: {
        readonly slowConfirmationMs: number;
        readonly gapRandomMs: number;
        readonly joinMs: number;
    };
}

export interface EdgeTrialPayload {
    readonly key: string;
    readonly sentAtMs: number;
    readonly filler: string;
}

export interface EdgeTrialSendRecord {
    readonly key: string;
    readonly atMs: number;
    /** The other sessions the sender's room snapshot listed at the send. */
    readonly audience: readonly string[];
    /** The handle's or the ledger's last state; `open` when the page was read before the message ended. */
    state: string;
    /** When the message first reached a state it cannot leave; undefined while it is open. */
    endedAtMs: number | undefined;
    /** Who had not confirmed when the ledger ended the message; empty for today's receipt. */
    missing: readonly string[];
    /** The platform's id of the message; undefined in the arms of the two ends and for a send that failed at the call. */
    msgId: string | undefined;
    /** The platform's id of the copy that the ledger of the two ends gave the server; today's arms keep `msgId` there. */
    serverMsgId: string | undefined;
    /** When and why today's carrier or the ledger handed the message to the server; undefined when it did not. */
    handedOver: EdgeTrialHandOver | undefined;
}

export interface EdgeTrialHandOver {
    readonly atMs: number;
    /**
     * In today's arms `receipt-exhausted` or another end of an RTC leg, or why RTC did not take the message at all, as
     * `no-route`. In those of the two ends an `EdgeHandOverReason`.
     */
    readonly reason: string;
    /** Who had not confirmed to the sender at that moment. */
    readonly unconfirmed: readonly string[];
}

/** One statement of the page's carriers on a message, its own or one it passes on; a control's own tries are left out. */
export interface EdgeTrialSettlement {
    readonly atMs: number;
    readonly msgId: string;
    readonly carrier: 'rtc' | 'ws';
    readonly kind: ALDeliverySettlement['kind'];
    readonly attemptId?: string;
    /** Why the copy was written. A queued message claimed again reads as an admission's, so a second such id is a resend. */
    readonly reason?: ALOutboundAttemptDispatchKind | 'unknown';
    readonly outcome?: string;
    /** The product's own words for a try that wrote no copy. */
    readonly detail?: string;
    /** Of a receipt: everybody who has confirmed so far. */
    readonly confirmed?: readonly string[];
    readonly complete?: boolean;
}

/**
 * How a message came: as the sender's first copy or a resend of its ledger, lent by a neighbour's cache, or by the carrier
 * that brought it: in today's arms either, in the ledger's the server.
 */
export type EdgeTrialArrivalWay = 'first-copy' | 'resend' | 'cache' | 'rtc' | 'ws';

export interface EdgeTrialReceiptRecord {
    readonly key: string;
    readonly atMs: number;
    readonly way: EdgeTrialArrivalWay;
}

export interface EdgeTrialResendRecord {
    readonly key: string;
    readonly atMs: number;
    readonly owed: readonly string[];
    /**
     * How many waits for confirmations had run out by then. A retry of a refused copy adds none, so it is 0 until a first
     * copy that RTC took went unanswered. Undefined in a run recorded before it was noted. Of edge delivery: how many
     * copies had left the page by then, since there a copy may also go again at once, when a receiver asks for it.
     */
    readonly waitsOver: number | undefined;
}

/** A resend that the product sent as a message of its own, to the recipients still missing. */
export interface EdgeTrialNarrowResend {
    readonly atMs: number;
    readonly msgId: string;
    readonly resendMsgId: string;
    readonly recipients: readonly string[];
}

/** A copy that the product's carrier did not take. */
export interface EdgeTrialRefusedCopy {
    readonly atMs: number;
    readonly msgId: string;
    /** From 1, the message's first copy. */
    readonly number: number;
    /** The carrier's verdict, as JSON. */
    readonly reason: string;
}

/**
 * A copy that the carrier had taken and that ended there. Nearly always edge delivery took it back itself, when a newer
 * copy replaced it while it waited for its channel; it was refused by nobody.
 */
export interface EdgeTrialWithdrawnCopy {
    readonly atMs: number;
    readonly msgId: string;
    readonly number: number;
    readonly by: 'newer-copy' | 'carrier';
    /** For one neighbour; the part for another still waited. */
    readonly hadLeft: boolean;
}

/** What the product's own edge delivery keeps to itself. */
export interface EdgeTrialEdgeDelivery {
    /** The trial's messages that it left to today's way. */
    readonly todaysWayMsgIds: readonly string[];
    readonly refusedCopies: readonly EdgeTrialRefusedCopy[];
    readonly withdrawnCopies: readonly EdgeTrialWithdrawnCopy[];
    /** Messages that ended later than their receipt setting says, since their page had stood still meanwhile. */
    readonly movedEnds: readonly { readonly msgId: string; readonly byMs: number; }[];
}

/** One data or lent frame this page put on a data channel, its own or one it relayed. */
export interface EdgeTrialFrameSent {
    readonly frameId: string;
    /** The trial messages in it: one, or each that a cache lent together. */
    readonly keys: readonly string[];
    readonly toSessionId: string;
    readonly atMs: number;
    /** What the channel still held when it took this frame. A page cannot see when a frame leaves it. */
    readonly unsentBytes: number;
}

export interface EdgeTrialFrameArrived {
    readonly frameId: string;
    readonly atMs: number;
    /** The neighbour it came from; undefined when the page never sent that neighbour anything over the link. */
    readonly fromSessionId: string | undefined;
}

/** What shows that the network was as asked: round trips as the page saw them, and what became of its peer connections. */
export interface EdgeTrialNetworkRecord {
    /** Of the connectivity checks on each open peer connection, sampled every few seconds. */
    readonly peerRoundTripsMs: readonly number[];
    /** Of a small HTTP request to the API, sampled as often. */
    readonly serverRoundTripsMs: readonly number[];
    readonly peerConnectionStates: Readonly<Record<string, number>>;
}

export interface EdgeTrialFrameCount {
    frames: number;
    bytes: number;
}

/**
 * One direction of a page's WebSocket. A frame here is a message as the page sends or receives it, one JSON text each,
 * and its bytes are that text before the socket compresses it: no page can read the compressed size.
 */
export interface EdgeTrialWebSocketDirection {
    readonly data: EdgeTrialFrameCount;
    /** ACKs of the trial's data and the server's receipts for it. */
    readonly confirmations: EdgeTrialFrameCount;
    /** Room state, layouts, RTC signalling, the clock, and the ACKs of those. */
    readonly other: EdgeTrialFrameCount;
}

export interface EdgeTrialWebSocketCounts {
    readonly sent: EdgeTrialWebSocketDirection;
    readonly received: EdgeTrialWebSocketDirection;
}

export interface EdgeTrialCacheCounts {
    /** Requests this page made for a gap in a stream. */
    gapRequests: number;
    /** Requests this page made because a link opened. */
    newNeighbourRequests: number;
    /** Requests this page had nothing for, by reason. */
    readonly misses: Record<EdgeCacheMissReason, number>;
    /** Room frames this page lent, each neighbour counted. */
    lentFrames: number;
    /** Borrowed frames this page already had, from the sender or another neighbour. */
    doubleRepairs: number;
    peakBytes: number;
}

/** What a page held of the room at one time, noted when it changes. */
export interface EdgeTrialRoomView {
    readonly atMs: number;
    /** Undefined while the page holds no accepted layout. */
    readonly layoutVersion: number | undefined;
    /** Each session's neighbours in that layout. */
    readonly nextHopsBySessionId: Readonly<Record<string, readonly string[]>>;
    /** The peers the platform would send to now. */
    readonly readyPeerIds: readonly string[];
}

/** One trial frame on one data channel of the page. */
export interface EdgeTrialHop {
    readonly atMs: number;
    readonly direction: 'sent' | 'received';
    readonly typeId: string;
    /** The same on every link that the message crosses. */
    readonly messageId: string;
    readonly originSessionId: string;
    readonly fromSessionId: string;
    readonly toSessionId: string;
    /** Undefined for a message to several. */
    readonly onlyRecipient: string | undefined;
    /** The trial message that a data frame carries; undefined for any other frame. */
    readonly key: string | undefined;
}

export interface EdgeTrialProbeRecord {
    readonly number: number;
    readonly atMs: number;
}

export interface EdgeTrialProbeSend extends EdgeTrialProbeRecord {
    readonly toSessionId: string;
}

/** The probe's two records are empty in a run that closes no link. */
export interface EdgeTrialLinkObservation {
    readonly roomViews: readonly EdgeTrialRoomView[];
    readonly hops: readonly EdgeTrialHop[];
    readonly deadLinkReportsAtMs: readonly number[];
    readonly probeSends: readonly EdgeTrialProbeSend[];
    readonly probeReceipts: readonly EdgeTrialProbeRecord[];
}

export interface EdgeTrialLinkPorts {
    readonly localPort: number;
    readonly remotePort: number;
}

/** One answer of the product that a channel is full, to a copy of any type. Joined confirmations of edge delivery get one. */
export interface EdgeTrialFullChannel {
    readonly atMs: number;
    readonly msgId: string;
    readonly typeId: string;
    readonly toSessionId: string;
    readonly unsentBytes: number;
}

/** One connection of a page to the server. A page that leaves is read before it closes, so its leaving is not in it. */
export interface EdgeTrialServerConnection {
    readonly openedAtMs: number | undefined;
    /** Set when the page's own code closed it. */
    readonly closedByPage:
        | { readonly atMs: number; readonly code: number | undefined; readonly reason: string | undefined; }
        | undefined;
    readonly end:
        | { readonly atMs: number; readonly code: number; readonly reason: string; readonly wasClean: boolean; }
        | undefined;
}

export interface EdgeTrialPageRecord {
    /** Undefined in a run that did not ask for it; one that closes a link always does. */
    readonly linkObservation: EdgeTrialLinkObservation | undefined;
    readonly cache: EdgeTrialCacheCounts;
    readonly sessionId: string;
    readonly sends: readonly EdgeTrialSendRecord[];
    readonly receipts: readonly EdgeTrialReceiptRecord[];
    /** Frames this page put on its data channels, its own and those it relayed, by message type. */
    readonly sentFrames: Readonly<Record<string, EdgeTrialFrameCount>>;
    /** Undefined in a run recorded before the trial counted it, as the counted runs of 2026-12-25 are. */
    readonly webSocket: EdgeTrialWebSocketCounts | undefined;
    /** In the order they were opened; undefined in a run recorded before they were noted. */
    readonly serverConnections: readonly EdgeTrialServerConnection[] | undefined;
    readonly lostFrames: number;
    readonly signatures: number;
    readonly verifications: number;
    /**
     * Sends the RTC carrier did not take, by reason: a run with a rate refusal is void. Of edge delivery the first copies
     * alone, since no other way states that a resend was refused; `edgeDelivery` has the later ones.
     */
    readonly refusals: Readonly<Record<string, number>>;
    /**
     * The same of the confirmations that the two ends send as messages of their own, edge delivery's among them. Empty in
     * today's arms, whose carrier confirms by itself and is not asked; undefined in a run recorded before they were told from `refusals`.
     */
    readonly confirmationRefusals: Readonly<Record<string, number>> | undefined;
    readonly resends: readonly EdgeTrialResendRecord[];
    /** Data and lent frames alone. With `framesArrived` of the other pages it tells each copy's way hop by hop. */
    readonly framesSent: readonly EdgeTrialFrameSent[];
    readonly framesArrived: readonly EdgeTrialFrameArrived[];
    /** Of the trial's messages alone. */
    readonly settlements: readonly EdgeTrialSettlement[];
    readonly fullChannels: readonly EdgeTrialFullChannel[];
    /** Undefined where the product sends the same message again. */
    readonly narrowResends: readonly EdgeTrialNarrowResend[] | undefined;
    /** Undefined in every arm but those of edge delivery. */
    readonly edgeDelivery: EdgeTrialEdgeDelivery | undefined;
    readonly network: EdgeTrialNetworkRecord;
    /** The longest the ledger's work waited past its due time for the page's shared engine to run it. */
    readonly longestLedgerDelayMs: number;
    readonly errors: readonly string[];
}

export interface EdgeTrialPage {
    enter(input: EdgeTrialPageInput): Promise<string>;
    readActiveSessionCount(): number;
    /** The sessions this page has an open link to. */
    readNeighbourIds(): readonly string[];
    startSending(
        input: {
            readonly delayMs: number;
            readonly intervalMs: number;
            readonly payloadBytes: number;
            /** How many messages leave in one task each time. */
            readonly messagesAtOnce: number;
        }
    ): void;
    stopSending(): void;
    readLayout(): Readonly<Record<string, readonly string[]>>;
    readLinkPorts(peerId: string): Promise<EdgeTrialLinkPorts>;
    /** From now on no connection to the peer can come up, however often the platform dials, until `releaseLink`. */
    holdLink(peerId: string): void;
    /** Ends the page's connection to the peer as the platform itself does, and the peer hears of it. */
    disconnectLink(peerId: string): void;
    releaseLink(peerId: string): Promise<void>;
    startProbe(input: { readonly toSessionId: string; readonly intervalMs: number; }): void;
    stopProbe(): void;
    readRecord(): EdgeTrialPageRecord;
}
