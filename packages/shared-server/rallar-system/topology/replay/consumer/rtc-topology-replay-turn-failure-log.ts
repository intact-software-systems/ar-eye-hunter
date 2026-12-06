import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { toErrorSummaryLine } from '@shared/resilience/to-error.ts';

import type { RtcTopologyReplayTurnFailure } from './rtc-topology-replay-contracts.ts';

/**
 * A publisher stream that keeps failing logs its first failure at once, then at most one line per interval. Past
 * `maxPublishers` failing streams each new note evicts the oldest, so the limit no longer holds for any of them.
 */
export const RTC_TOPOLOGY_REPLAY_FAILURE_LOG_POLICY = { intervalMs: 60_000, maxPublishers: 1_000 } as const;

export namespace RtcTopologyReplayTurnFailureLog {
    export interface Dependencies {
        readonly nowMs: () => number;
        readonly intervalMs: number;
        readonly maxPublishers: number;
    }
}

/**
 * One warning line per publisher stream per interval, the no-publisher case (a failed discovery) keyed as null. A
 * publisher whose turn succeeds is cleared, so its next failure logs at once.
 */
export class RtcTopologyReplayTurnFailureLog {
    readonly #nowMs: () => number;
    readonly #writtenAtByPublisher: LatestRepository<string | null, number>;

    constructor(dependencies: RtcTopologyReplayTurnFailureLog.Dependencies) {
        this.#nowMs = dependencies.nowMs;
        this.#writtenAtByPublisher = new LatestRepository({
            ttlMs: dependencies.intervalMs,
            maxEntries: dependencies.maxPublishers
        });
    }

    writeTurnFailure(failure: RtcTopologyReplayTurnFailure): void {
        const activity = failure.publisherStreamId === null
            ? 'before reading any publisher stream'
            : `reading publisher stream ${failure.publisherStreamId}`;
        this.#write(failure.publisherStreamId, activity, failure.error);
    }

    writeEntryFailure(publisherStreamId: string, error: Error): void {
        this.#write(publisherStreamId, `handling an entry from publisher stream ${publisherStreamId}`, error);
    }

    clearFailure(publisherStreamId: string | null): void {
        this.#writtenAtByPublisher.delete(publisherStreamId);
    }

    #write(publisherStreamId: string | null, activity: string, error: Error): void {
        const nowMs = this.#nowMs();
        if (this.#writtenAtByPublisher.readAt(publisherStreamId, nowMs) !== undefined) {
            return;
        }
        this.#writtenAtByPublisher.acceptAt({ key: publisherStreamId, value: nowMs, nowEpochMs: nowMs });
        console.warn(
            `RTC topology replay turn failed ${activity}; the next turn retries it. ${toErrorSummaryLine(error)}`
        );
    }
}
