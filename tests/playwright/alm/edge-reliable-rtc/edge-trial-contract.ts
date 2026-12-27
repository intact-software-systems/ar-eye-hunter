import type { EdgeCacheMissReason } from './ledger/edge-relay-cache.ts';

/**
 * `today` sends with the `receiver` receipt over RTC alone, `today-fallback` over Rallar's default carrier, RTC with the
 * WebSocket as its fallback; `ends-only` is the ledger of the two ends; `ends-and-cache` adds the relay cache.
 * `early-fallback` is `today-fallback` handing over after one resend, `deadline-fallback` at the first missed deadline.
 * `today-missing-everywhere` is `today-missing` on topics the server stores as well.
 * `today-missing` and `early-missing` are the first two with a copy for the unconfirmed recipients alone.
 */
export const EDGE_TRIAL_ARMS = [
    'today',
    'today-fallback',
    'early-fallback',
    'deadline-fallback',
    'today-missing',
    'today-missing-everywhere',
    'early-missing',
    'ends-only',
    'ends-and-cache'
] as const;

export type EdgeTrialArm = typeof EDGE_TRIAL_ARMS[number];

/** The topic of today's arms. */
export const EDGE_TRIAL_DATA_TOPIC_ID = 'room.edge.data';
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
    /** How long a page waits for a missing position before it asks its neighbour's cache. */
    readonly gapWaitMs: number;
    /** The share of data and confirmation frames each hop loses on purpose; 0 in every measured run. */
    readonly lossShare: number;
    readonly cacheForgetShare: number;
    /** Notes each layout and link of the page, and each trial frame on its data channels. */
    readonly observesLinks: boolean;
    /** Lets the run hold and close links of the page, and send probes over them. */
    readonly closesLinks: boolean;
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
    /** When and why today's carrier handed the message to the server; undefined when it did not. */
    handedOver: EdgeTrialHandOver | undefined;
    /** Whom today's receipt last stated confirmed and unconfirmed; undefined in the arms of the two ends. */
    receipt: EdgeTrialStatedReceipt | undefined;
}

export interface EdgeTrialStatedReceipt {
    readonly confirmed: readonly string[];
    readonly unconfirmed: readonly string[];
    /** Whom a carrier recorded outside the audience. */
    readonly outside: readonly string[];
}

export interface EdgeTrialHandOver {
    readonly atMs: number;
    /** `receipt-exhausted` or another end of an RTC leg, or why RTC did not take the message at all, as `no-route`. */
    readonly reason: string;
    /** Who had not confirmed to the sender at that moment; undefined in a run recorded before the trial kept it. */
    readonly unconfirmed: readonly string[] | undefined;
}

/**
 * How a message came: as the sender's first copy or a resend of its ledger, lent by a neighbour's cache, or in today's
 * arms by the carrier that brought it.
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
}

/** One data or lent frame this page put on a data channel, its own or one it relayed. */
export interface EdgeTrialFrameSent {
    readonly frameId: string;
    /** The trial messages in it: one, or each that a cache lent together. */
    readonly keys: readonly string[];
    readonly toSessionId: string;
    readonly atMs: number;
}

export interface EdgeTrialFrameArrived {
    readonly frameId: string;
    readonly atMs: number;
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

/** How one page saw the room from `atMs` on: whom it lists, whom it has a link to, and the layout it holds. */
export interface EdgeTrialConnectionView {
    readonly atMs: number;
    readonly openSockets: number;
    readonly listedSessionIds: readonly string[];
    readonly neighbourIds: readonly string[];
    readonly layoutVersion: number | undefined;
    readonly nextHopIds: readonly string[];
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

export interface EdgeTrialPageRecord {
    /** Undefined in a run that did not ask for it; one that closes a link always does. */
    readonly linkObservation: EdgeTrialLinkObservation | undefined;
    /** Undefined in a run recorded before the trial kept them. */
    readonly connectionViews: readonly EdgeTrialConnectionView[] | undefined;
    readonly cache: EdgeTrialCacheCounts;
    readonly sessionId: string;
    readonly sends: readonly EdgeTrialSendRecord[];
    readonly receipts: readonly EdgeTrialReceiptRecord[];
    /** Frames this page put on its data channels, its own and those it relayed, by message type. */
    readonly sentFrames: Readonly<Record<string, EdgeTrialFrameCount>>;
    /** Undefined in a run recorded before the trial counted it, as the counted runs of 2026-12-25 are. */
    readonly webSocket: EdgeTrialWebSocketCounts | undefined;
    readonly lostFrames: number;
    readonly signatures: number;
    readonly verifications: number;
    /** Sends the RTC carrier did not take, by reason: a run with a rate refusal is void. */
    readonly refusals: Readonly<Record<string, number>>;
    readonly resends: readonly EdgeTrialResendRecord[];
    /** Data and lent frames alone. With `framesArrived` of the other pages it tells each copy's way hop by hop. */
    readonly framesSent: readonly EdgeTrialFrameSent[];
    readonly framesArrived: readonly EdgeTrialFrameArrived[];
    readonly network: EdgeTrialNetworkRecord;
    /** The longest the ledger's work waited past its due time for the page's shared engine to run it. */
    readonly longestLedgerDelayMs: number;
    readonly errors: readonly string[];
}

export interface EdgeTrialPage {
    enter(input: EdgeTrialPageInput): Promise<string>;
    readSessionId(): string;
    /** The UDP ports the page's peer connections send from. */
    readPeerPorts(): Promise<readonly number[]>;
    /** Closes the page's WebSocket and lets it reach no server. */
    cutConnection(): void;
    restoreConnection(): void;
    readActiveSessionCount(): number;
    /** The sessions this page has an open link to. */
    readNeighbourIds(): readonly string[];
    startSending(
        input: { readonly delayMs: number; readonly intervalMs: number; readonly payloadBytes: number; }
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
