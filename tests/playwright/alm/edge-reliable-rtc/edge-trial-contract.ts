/**
 * `today` sends with the `receiver` receipt over RTC alone, `today-fallback` over Rallar's default carrier, RTC with the
 * WebSocket as its fallback; `ends-only` is the ledger of the two ends; `ends-and-cache` adds the relay cache.
 */
export type EdgeTrialArm = 'today' | 'today-fallback' | 'ends-only' | 'ends-and-cache';

export const EDGE_TRIAL_DATA_TYPE_ID = 'edge.trial.data.v1';
export const EDGE_TRIAL_CONFIRMATION_TYPE_ID = 'edge.trial.confirmation.v1';
export const EDGE_TRIAL_CACHE_REQUEST_TYPE_ID = 'edge.trial.cache-request.v1';
export const EDGE_TRIAL_CACHED_TYPE_ID = 'edge.trial.cached.v1';
export const EDGE_TRIAL_GLOBAL = 'edgeTrialPage';
/** Today's schedule for an at-least-once RTC send, which both arms keep: resent at 2, 4 and 6 s, given up at 8 s. */
export const EDGE_TRIAL_ACK_TIMEOUT_MS = 2_000;
export const EDGE_TRIAL_MAX_RESENDS = 3;
export const EDGE_TRIAL_TTL_MS = 30_000;

export interface EdgeTrialPageInput {
    readonly arm: EdgeTrialArm;
    readonly apiBaseUrl: string;
    readonly pageName: string;
    readonly roomId: string;
    readonly createsRoom: boolean;
    readonly ackDelayMs: number;
    /** The share of data and confirmation frames each hop loses on purpose; 0 in every measured run. */
    readonly lossShare: number;
    readonly cacheForgetShare: number;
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
}

export interface EdgeTrialReceiptRecord {
    readonly key: string;
    readonly atMs: number;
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
    requests: number;
    /** Requests this page had nothing for. */
    misses: number;
    /** Room frames this page lent, each neighbour counted. */
    lentFrames: number;
    /** Borrowed frames this page already had, from the sender or another neighbour. */
    doubleRepairs: number;
    peakBytes: number;
}

export interface EdgeTrialPageRecord {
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
    readonly resends: number;
    /** The longest the ledger's work waited past its due time for the page's shared engine to run it. */
    readonly longestLedgerDelayMs: number;
    readonly errors: readonly string[];
}

export interface EdgeTrialPage {
    enter(input: EdgeTrialPageInput): Promise<string>;
    readActiveSessionCount(): number;
    startSending(
        input: { readonly delayMs: number; readonly intervalMs: number; readonly payloadBytes: number; }
    ): void;
    stopSending(): void;
    readRecord(): EdgeTrialPageRecord;
}
