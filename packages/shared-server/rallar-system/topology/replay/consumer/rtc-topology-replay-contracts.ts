import type { RtcTopologyDeliveryLogEntry } from '../delivery/rtc-topology-delivery-contracts.ts';

export interface RtcTopologyReplayEntryHandlingResult {
    readonly status: 'delivered' | 'current-repair' | 'no-local-recipient' | 'send-failed' | 'gap';
}

export interface RtcTopologyReplayEntryHandler {
    handle(
        entry: RtcTopologyDeliveryLogEntry,
        databaseNowEpochMs: number,
        signal: AbortSignal
    ): Promise<RtcTopologyReplayEntryHandlingResult>;
}

export interface RtcTopologyReplayTurnFailure {
    /** The publisher stream the turn was reading when it failed; null when it failed discovering publishers. */
    readonly publisherStreamId: string | null;
    readonly error: Error;
}

export interface RtcTopologyReplayPort {
    initializeConsumer(
        input: RtcTopologyReplayConsumerInput
    ): Promise<readonly RtcTopologyReplayCursorSnapshot[]>;
    discoverPublishers(
        input: RtcTopologyReplayConsumerInput
    ): Promise<readonly RtcTopologyReplayCursorSnapshot[]>;
    capturePage(input: RtcTopologyReplayPageInput): Promise<RtcTopologyReplayPageResult>;
    compareAndSetCursor(
        input: RtcTopologyReplayCursorCasInput
    ): Promise<RtcTopologyReplayCursorCasResult>;
}

export interface RtcTopologyReplayServicePolicy {
    readonly antiEntropyIntervalMs: number;
    readonly pageSize: number;
    readonly maxPagesPerTurn: number;
    readonly maxEntriesPerTurn: number;
}

export interface RtcTopologyReplayCursorSnapshot {
    readonly consumerStreamId: string;
    readonly publisherStreamId: string;
    readonly headSequence: number;
    readonly retainedFromSequence: number;
    readonly lastProcessedSequence: number;
    readonly cursorUpdatedAtEpochMs: number;
    readonly publisherLeaseExpiresAtEpochMs: number;
}

export interface RtcTopologyReplayConsumerInput {
    readonly consumerStreamId: string;
}

export interface RtcTopologyReplayPageInput extends RtcTopologyReplayConsumerInput {
    readonly publisherStreamId: string;
    readonly pageSize: number;
}

interface RtcTopologyReplayCapture {
    readonly capturedHeadSequence: number;
    readonly retainedFromSequence: number;
    readonly databaseNowEpochMs: number;
}

export type RtcTopologyReplayPageResult =
    | (
        & RtcTopologyReplayCapture
        & Readonly<{
            status: 'caught-up';
            cursorSequence: number;
        }>
    )
    | (
        & RtcTopologyReplayCapture
        & Readonly<{
            status: 'gap';
            cursorSequence: number;
        }>
    )
    | (
        & RtcTopologyReplayCapture
        & Readonly<{
            status: 'page';
            expectedCursorSequence: number;
            entries: readonly RtcTopologyDeliveryLogEntry[];
            hasMore: boolean;
        }>
    )
    /**
     * Since the consumer's last discovery, maintenance released its cursor on a lapsed publisher that retains nothing,
     * or retired the publisher; nothing is left to replay from it.
     */
    | Readonly<{ status: 'released'; }>;

export interface RtcTopologyReplayCursorCasInput extends RtcTopologyReplayConsumerInput {
    readonly publisherStreamId: string;
    readonly expectedSequence: number;
    readonly nextSequence: number;
}

export type RtcTopologyReplayCursorCasResult =
    | Readonly<{ status: 'advanced'; }>
    | Readonly<{ status: 'conflict'; currentSequence: number; }>
    | Readonly<{ status: 'missing'; }>;

export interface RtcTopologyReplayCursorRetirementInput {
    readonly retentionMs: number;
    readonly pageSize: number;
}

export interface RtcTopologyReplayCursorRetirementResult {
    readonly deletedCursorCount: number;
}

/**
 * The rows that keep a lapsed stream from retirement: a stream is held while a live runtime-state row in `namespace`
 * has a key from `keyPrefixBeforeStreamId || streamId || keyPrefixAfterStreamId` up to, not including,
 * `keyPrefixBeforeStreamId || streamId || keyPrefixEndAfterStreamId`.
 */
export interface RtcTopologyReplayStreamHoldingRows {
    readonly namespace: string;
    readonly keyPrefixBeforeStreamId: string;
    readonly keyPrefixAfterStreamId: string;
    readonly keyPrefixEndAfterStreamId: string;
}

export interface RtcTopologyReplayStreamRetirementPolicy {
    /** How long a lapsed stream is kept at least, so that the holding row a late write adds lands before it goes. */
    readonly retireAfterLapseMs: number;
    /** How long after its lapse a holding row still keeps a stream; past it, a row that outlived its writer does not. */
    readonly holderRetentionCapMs: number;
    readonly holdingRows: RtcTopologyReplayStreamHoldingRows;
}

export interface RtcTopologyReplayStreamRetirementInput extends RtcTopologyReplayStreamRetirementPolicy {
    readonly pageSize: number;
}

export interface RtcTopologyReplayStreamRetirementResult {
    readonly deletedStreamCount: number;
}
