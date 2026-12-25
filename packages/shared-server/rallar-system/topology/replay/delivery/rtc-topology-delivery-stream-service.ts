import { createDefaultBackgroundTimers, type Timers } from '@shared/resilience/timers.ts';

import type {
    RtcTopologyReplayCursorRetirementInput,
    RtcTopologyReplayCursorRetirementResult,
    RtcTopologyReplayStreamRetirementInput,
    RtcTopologyReplayStreamRetirementPolicy,
    RtcTopologyReplayStreamRetirementResult
} from '../consumer/rtc-topology-replay-contracts.ts';
import type {
    RtcTopologyDeliveryCompactionInput,
    RtcTopologyDeliveryCompactionResult,
    RtcTopologyDeliveryStreamLeaseRenewalInput,
    RtcTopologyDeliveryStreamLeaseRenewalResult,
    RtcTopologyDeliveryStreamRegistrationInput,
    RtcTopologyDeliveryStreamRegistrationResult
} from './rtc-topology-delivery-contracts.ts';
import {
    assertRtcTopologyDeliveryStreamId,
    isRtcTopologyDeliveryStatementTimeout
} from './rtc-topology-delivery-validation.ts';

/**
 * Above the 60 s reservation lease of a connect the lapsed process accepted, so the holder record that connect writes,
 * at most 55 s after the lapse, lands before the stream can go.
 */
export const RTC_TOPOLOGY_DELIVERY_STREAM_RETIRE_AFTER_LAPSE_MS = 120_000;
export const RTC_TOPOLOGY_DELIVERY_STREAM_HOLDER_RETENTION_CAP_MS = 24 * 60 * 60 * 1_000;

export interface RtcTopologyDeliveryStreamMaintenancePort {
    registerStream(
        input: RtcTopologyDeliveryStreamRegistrationInput
    ): Promise<RtcTopologyDeliveryStreamRegistrationResult>;
    renewStreamLease(
        input: RtcTopologyDeliveryStreamLeaseRenewalInput
    ): Promise<RtcTopologyDeliveryStreamLeaseRenewalResult>;
    compactExpiredEntries(
        input: RtcTopologyDeliveryCompactionInput
    ): Promise<RtcTopologyDeliveryCompactionResult>;
    retireExpiredConsumerCursors(
        input: RtcTopologyReplayCursorRetirementInput
    ): Promise<RtcTopologyReplayCursorRetirementResult>;
    retireEmptyStreams(
        input: RtcTopologyReplayStreamRetirementInput
    ): Promise<RtcTopologyReplayStreamRetirementResult>;
}

export interface RtcTopologyDeliveryStreamScheduler {
    repeat(task: () => Promise<void>, intervalMs: number): () => void;
}

export interface RtcTopologyDeliveryStreamPolicy {
    readonly heartbeatIntervalMs: number;
    readonly leaseDurationMs: number;
    readonly compactionIntervalMs: number;
    readonly compactionPageSize: number;
    readonly consumerRetentionMs: number;
    readonly streamRetirement: RtcTopologyReplayStreamRetirementPolicy;
}

export class RtcTopologyDeliveryLeaseLostError extends Error {
    readonly code = 'rtc-topology-delivery-lease-lost';

    constructor(message: string) {
        super(message);
        this.name = 'RtcTopologyDeliveryLeaseLostError';
    }
}

interface RtcTopologyDeliveryStreamServiceOptions {
    readonly streamId: string;
    readonly repository: RtcTopologyDeliveryStreamMaintenancePort;
    readonly policy: RtcTopologyDeliveryStreamPolicy;
    readonly scheduler?: RtcTopologyDeliveryStreamScheduler;
    readonly timers?: Timers;
    readonly onHealthFailure: (error: Error) => void;
    readonly onCompactionFailure?: (error: Error) => void;
}

export class RtcTopologyDeliveryStreamService {
    readonly #streamId: string;
    readonly #repository: RtcTopologyDeliveryStreamMaintenancePort;
    readonly #policy: RtcTopologyDeliveryStreamPolicy;
    readonly #scheduler: RtcTopologyDeliveryStreamScheduler;
    readonly #timers: Timers;
    readonly #onHealthFailure: (error: Error) => void;
    readonly #onCompactionFailure: (error: Error) => void;
    #startPromise: Promise<void> | undefined;
    #stops: Array<() => void> = [];
    #cancelLeaseDeadline: () => void = () => undefined;
    #leaseDeadlineMs = 0;
    #stopped = false;
    #heartbeatRunning = false;
    #compactionRunning = false;

    constructor(options: RtcTopologyDeliveryStreamServiceOptions) {
        assertRtcTopologyDeliveryStreamId(options.streamId);
        this.#streamId = options.streamId;
        this.#repository = options.repository;
        this.#policy = options.policy;
        this.#scheduler = options.scheduler ?? intervalScheduler;
        this.#timers = options.timers ?? createMonotonicBackgroundTimers();
        this.#onHealthFailure = options.onHealthFailure;
        this.#onCompactionFailure = options.onCompactionFailure ?? (() => undefined);
    }

    start(): Promise<void> {
        this.#startPromise ??= this.#registerAndSchedule();
        return this.#startPromise;
    }

    stop(): void {
        if (this.#stopped) {
            return;
        }
        this.#stopped = true;
        this.#cancelLeaseDeadline();
        const stops = this.#stops;
        this.#stops = [];
        for (const stop of stops) {
            stop();
        }
    }

    /**
     * False from the deadline on, which can come before the timer that fences at it, and once no renewal keeps the
     * lease: never true while a surviving process may take the lease for lapsed.
     */
    hasValidLease(): boolean {
        return !this.#stopped && this.#timers.nowMs() < this.#leaseDeadlineMs;
    }

    async #registerAndSchedule(): Promise<void> {
        const sentAtMs = this.#timers.nowMs();
        const registration = await this.#repository.registerStream({
            streamId: this.#streamId,
            leaseDurationMs: this.#policy.leaseDurationMs
        });
        if (registration.status === 'conflict') {
            throw new RtcTopologyDeliveryLeaseLostError(
                `RTC topology delivery stream ${this.#streamId} is already registered`
            );
        }
        if (this.#stopped) {
            return;
        }

        this.#armLeaseDeadline(sentAtMs);
        this.#stops.push(
            this.#scheduler.repeat(
                async () => await this.#runHeartbeat(),
                this.#policy.heartbeatIntervalMs
            ),
            this.#scheduler.repeat(
                async () => await this.#runCompaction(),
                this.#policy.compactionIntervalMs
            )
        );
    }

    async #runHeartbeat(): Promise<void> {
        if (this.#stopped || this.#heartbeatRunning || this.#fenceIfExpired()) {
            return;
        }
        this.#heartbeatRunning = true;
        try {
            const sentAtMs = this.#timers.nowMs();
            const renewal = await this.#repository.renewStreamLease({
                streamId: this.#streamId,
                leaseDurationMs: this.#policy.leaseDurationMs
            });
            if (this.#stopped || this.#fenceIfExpired()) {
                return;
            }
            if (renewal.status === 'renewed') {
                this.#armLeaseDeadline(sentAtMs);
            }
            else {
                const error = new RtcTopologyDeliveryLeaseLostError(
                    `RTC topology delivery stream ${this.#streamId} lost its lease`
                );
                this.stop();
                this.#onHealthFailure(error);
            }
        }
        catch (error) {
            if (this.#stopped || this.#fenceIfExpired()) {
                return;
            }
            // The cancelled UPDATE granted no extra time. The existing heartbeat and deadline stay armed.
            if (error instanceof Error && isRtcTopologyDeliveryStatementTimeout(error)) {
                console.warn(
                    'RTC topology delivery heartbeat timed out. Keeping the confirmed lease until its deadline'
                );
                return;
            }
            this.stop();
            this.#onHealthFailure(
                error instanceof Error
                    ? error
                    : new Error('RTC topology delivery heartbeat failed', { cause: error })
            );
        }
        finally {
            this.#heartbeatRunning = false;
        }
    }

    /**
     * The database sets the expiry at its own execution time, at or after the send, so while this process's clock
     * keeps pace with the database's a deadline counted from the send never passes later than the expiry a surviving
     * process acts on.
     */
    #armLeaseDeadline(sentAtMs: number): void {
        this.#cancelLeaseDeadline();
        this.#leaseDeadlineMs = sentAtMs + this.#policy.leaseDurationMs;
        this.#cancelLeaseDeadline = this.#timers.schedule(
            () => this.#fenceAtLeaseDeadline(),
            Math.max(0, this.#leaseDeadlineMs - this.#timers.nowMs())
        );
    }

    /** Promise continuations can run before an overdue deadline timer. */
    #fenceIfExpired(): boolean {
        if (this.#timers.nowMs() < this.#leaseDeadlineMs) {
            return false;
        }
        this.#fenceAtLeaseDeadline();
        return true;
    }

    #fenceAtLeaseDeadline(): void {
        if (this.#stopped) {
            return;
        }
        this.stop();
        this.#onHealthFailure(
            new RtcTopologyDeliveryLeaseLostError(
                `RTC topology delivery stream ${this.#streamId} lease ran out by the process's own clock without an answered renewal`
            )
        );
    }

    async #runCompaction(): Promise<void> {
        if (this.#stopped || this.#compactionRunning) {
            return;
        }
        this.#compactionRunning = true;
        try {
            await this.#repository.compactExpiredEntries({
                pageSize: this.#policy.compactionPageSize
            });
            await this.#repository.retireExpiredConsumerCursors({
                retentionMs: this.#policy.consumerRetentionMs,
                pageSize: this.#policy.compactionPageSize
            });
            await this.#repository.retireEmptyStreams({
                ...this.#policy.streamRetirement,
                pageSize: this.#policy.compactionPageSize
            });
        }
        catch (error) {
            this.#onCompactionFailure(
                error instanceof Error
                    ? error
                    : new Error('RTC topology delivery compaction failed', { cause: error })
            );
        }
        finally {
            this.#compactionRunning = false;
        }
    }
}

const intervalScheduler: RtcTopologyDeliveryStreamScheduler = {
    repeat: (task, intervalMs) => {
        const timer = setInterval(() => {
            void task();
        }, intervalMs);
        return () => clearInterval(timer);
    }
};

/** The deadline counts elapsed time, so it reads a monotonic clock: a wall-clock step must not move it. */
function createMonotonicBackgroundTimers(): Timers {
    return { ...createDefaultBackgroundTimers(), nowMs: () => performance.now() };
}
