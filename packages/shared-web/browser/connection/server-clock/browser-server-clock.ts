import type { PlatformBuild } from '@shared/api/api-config.ts';
import { Command, CommandTimedOutError } from '@shared/cache/Command.ts';
import { Either } from '@shared/resilience/Either.ts';
import {
    computeRemoteClockOverlap,
    computeRemoteClockRemainingAgeMs,
    type ComputeRemoteClockOverlapInput,
    type RemoteClockObservation,
    type RemoteClockPolicy,
    type RemoteClockWindow
} from '@shared/resilience/remote-clock.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    readServerClockSample,
    TransientClockError,
    type ServerClockReadFailure,
    type ServerClockSample,
    type ServerClockSampleDependencies
} from './read-server-clock-sample.ts';

export namespace BrowserServerClock {
    export type Sample = (
        signal: AbortSignal,
        nowMonotonicMs: () => number
    ) => Promise<Either<ServerClockReadFailure, ServerClockSample>>;
    export interface Config {
        readonly baseUrl: string;
        readonly expectedServerPeerId: string;
        readonly requestTimeoutMs: number;
        readonly policy: RemoteClockPolicy;
        /** The widest window a first observation may give: a connection that starts near the policy's limit soon ends. */
        readonly maxEntryUncertaintyMs: number;
    }

    export interface Failure {
        readonly code:
            | ServerClockReadFailure['code']
            | 'unavailable'
            | 'closed'
            | 'invalidated'
            | 'timeout'
            | 'invalid-observation'
            | 'discontinuity';
        readonly cause: Error;
        /** Only a sample that answered with an observation, which the clock then refused, measured a round trip. */
        readonly roundTripMs?: number;
    }

    /** Hears the server's build from each observation the clock accepts, held or not. */
    export type ServerBuildSink = (build: PlatformBuild | null) => void;

    export interface Dependencies extends ServerClockSampleDependencies {
        readonly serverBuildSink: ServerBuildSink;
        /** The device's wall time, only to notice what monotonic time missed while the device slept. */
        readonly nowDeviceEpochMs: () => number;
    }
}

/**
 * The time a device's monotonic clock missed since a request, as while it slept: the largest rise of its wall clock
 * against it. Taken above the lowest offset seen, so that a wall clock set back does not hide a sleep after it. Never a
 * sum of rises, which would add up rounding noise: of two sleeps with a set back between them, within one reading, only
 * the larger rise counts.
 */
class UnmeasuredTime {
    #lowestOffsetMs: number;
    #elapsedMs = 0;

    constructor(wallOffsetMs: number) {
        this.#lowestOffsetMs = wallOffsetMs;
    }

    get elapsedMs(): number {
        return this.#elapsedMs;
    }

    recordWallOffset(wallOffsetMs: number): void {
        this.#lowestOffsetMs = Math.min(this.#lowestOffsetMs, wallOffsetMs);
        this.#elapsedMs = Math.max(this.#elapsedMs, wallOffsetMs - this.#lowestOffsetMs);
    }
}

interface ServerClockReading {
    readonly observation: RemoteClockObservation;
    readonly unmeasured: UnmeasuredTime;
}

/** The readings that give the window its bounds, often one for both. Both bounds of every reading age alike. */
interface HeldReadings {
    readonly earliest: ServerClockReading;
    readonly latest: ServerClockReading;
}

export class BrowserServerClock {
    readonly #config: BrowserServerClock.Config;
    readonly #dependencies: BrowserServerClock.Dependencies;
    readonly #flights = new SingleFlight<number, Either<BrowserServerClock.Failure, RemoteClockWindow>>();
    #generation = 0;
    #closed = false;
    #held: HeldReadings | undefined;
    /** Of the request in flight, which the device may sleep through. */
    #requestUnmeasured: UnmeasuredTime | undefined;
    #fault: BrowserServerClock.Failure | undefined;
    #controller: AbortController | undefined;
    #lastMonotonicMs: number | undefined;

    constructor(config: BrowserServerClock.Config, dependencies: BrowserServerClock.Dependencies) {
        if (!Number.isFinite(config.requestTimeoutMs) || config.requestTimeoutMs <= 0) {
            throw new RangeError('Server clock request timeout must be positive and finite.');
        }
        this.#config = { ...config, policy: { ...config.policy } };
        this.#dependencies = dependencies;
    }

    readWindow(): Either<BrowserServerClock.Failure, RemoteClockWindow> {
        return this.#readCurrentWindow(this.#readMonotonicMs(this.#generation));
    }

    /** Zero when no observation is held: closing, invalidation and every fault drop it. */
    readRemainingAgeMs(): number {
        const held = this.#held;
        if (held === undefined) {
            return 0;
        }
        const nowMonotonicMs = this.#dependencies.nowMonotonicMs();
        this.#recordUnmeasuredTime(nowMonotonicMs);
        const input = this.#toOverlapInput([held.earliest, held.latest], nowMonotonicMs);
        return Math.max(0, computeRemoteClockRemainingAgeMs(input));
    }

    refresh(sample?: BrowserServerClock.Sample): Promise<Either<BrowserServerClock.Failure, RemoteClockWindow>> {
        const failure = this.#currentFailure;
        if (failure) {
            return Promise.resolve(Either.ofLeft(failure));
        }
        const generation = this.#generation;
        return this.#flights.run(generation, () => this.#refreshObservation(generation, sample));
    }

    /** The connection owner must stop epoch-dependent work before reacquiring after suspension or discontinuity. */
    invalidate(): void {
        this.#generation += 1;
        this.#held = undefined;
        this.#requestUnmeasured = undefined;
        this.#fault = undefined;
        this.#lastMonotonicMs = undefined;
        const controller = this.#controller;
        this.#controller = undefined;
        controller?.abort();
    }

    async close(): Promise<void> {
        this.#closed = true;
        this.invalidate();
        await Promise.all(this.#flights.completions());
    }

    async #refreshObservation(
        generation: number,
        sample: BrowserServerClock.Sample | undefined
    ): Promise<Either<BrowserServerClock.Failure, RemoteClockWindow>> {
        const controller = new AbortController();
        this.#controller = controller;
        const unmeasured = new UnmeasuredTime(this.#readWallOffsetMs(this.#readMonotonicMs(generation)));
        this.#requestUnmeasured = unmeasured;
        const command = this.#createSampleCommand(generation, sample, controller);
        try {
            const result = await command.run();
            if (this.#closed || generation !== this.#generation) {
                return this.#obsoleteAttempt();
            }
            return result.fold<Either<BrowserServerClock.Failure, RemoteClockWindow>>(
                (failure) => Either.ofLeft(failure),
                (sample) =>
                    this.#adoptSample(sample, unmeasured).mapLeft((failure) => ({
                        ...failure,
                        roundTripMs: sample.responseReceivedAtMonotonicMs - sample.requestStartedAtMonotonicMs
                    }))
            );
        }
        catch (error) {
            if (this.#closed || generation !== this.#generation) {
                return this.#obsoleteAttempt();
            }
            return Either.ofLeft({
                code: error instanceof CommandTimedOutError ? 'timeout' : 'network',
                cause: toError(error)
            });
        }
        finally {
            if (this.#controller === controller) {
                this.#controller = undefined;
                this.#requestUnmeasured = undefined;
            }
        }
    }

    #createSampleCommand(
        generation: number,
        sample: BrowserServerClock.Sample | undefined,
        controller: AbortController
    ): Command<Either<ServerClockReadFailure, ServerClockSample>> {
        const nowMonotonicMs = () => this.#readMonotonicMs(generation);
        return new Command(
            (signal) =>
                sample ? sample(signal ?? controller.signal, nowMonotonicMs) : readServerClockSample({
                    baseUrl: this.#config.baseUrl,
                    expectedServerPeerId: this.#config.expectedServerPeerId,
                    signal
                }, {
                    fetch: this.#dependencies.fetch,
                    nowMonotonicMs
                }),
            { signal: controller.signal, timeoutMs: this.#config.requestTimeoutMs, maxAttempts: 1 }
        );
    }

    #adoptSample(
        sample: ServerClockSample,
        unmeasured: UnmeasuredTime
    ): Either<BrowserServerClock.Failure, RemoteClockWindow> {
        const nowMonotonicMs = this.#readMonotonicMs(this.#generation);
        const previous = this.#readCurrentWindow(nowMonotonicMs);
        if (previous.left !== undefined && previous.left.code !== 'unavailable') {
            return Either.ofLeft(previous.left);
        }
        const reading = { observation: sample, unmeasured };
        const { policy, maxEntryUncertaintyMs } = this.#config;
        const candidate = computeRemoteClockOverlap({
            ...this.#toOverlapInput([reading], nowMonotonicMs),
            policy: this.#held === undefined ? { ...policy, maxUncertaintyMs: maxEntryUncertaintyMs } : policy
        });
        if (candidate.left !== undefined) {
            return Either.ofLeft({
                code: 'invalid-observation',
                cause: new TransientClockError(candidate.left.join(' '))
            });
        }
        const next = candidate.right!;
        const held = this.#held ?? { earliest: reading, latest: reading };
        const current = previous.right ?? next;
        this.#held = {
            earliest: next.earliestEpochMs > current.earliestEpochMs ? reading : held.earliest,
            latest: next.latestEpochMs < current.latestEpochMs ? reading : held.latest
        };
        const adopted = this.#readCurrentWindow(nowMonotonicMs);
        if (adopted.right !== undefined) {
            this.#dependencies.serverBuildSink(sample.serverBuild);
        }
        return adopted;
    }

    #readCurrentWindow(nowMonotonicMs: number): Either<BrowserServerClock.Failure, RemoteClockWindow> {
        const failure = this.#currentFailure;
        if (failure) {
            return Either.ofLeft(failure);
        }
        if (this.#held === undefined) {
            return Either.ofLeft({ code: 'unavailable', cause: new Error('No server clock observation.') });
        }
        const { earliest, latest } = this.#held;
        const window = computeRemoteClockOverlap(this.#toOverlapInput([earliest, latest], nowMonotonicMs));
        if (window.left !== undefined) {
            return this.#recordDiscontinuity(window.left.join(' '));
        }
        return Either.ofRight(window.right!);
    }

    #toOverlapInput(readings: readonly ServerClockReading[], nowMonotonicMs: number): ComputeRemoteClockOverlapInput {
        return {
            readings: readings.map(({ observation, unmeasured }) => ({
                observation,
                unmeasuredElapsedMs: unmeasured.elapsedMs
            })),
            policy: this.#config.policy,
            nowMonotonicMs
        };
    }

    #recordUnmeasuredTime(nowMonotonicMs: number): void {
        const wallOffsetMs = this.#readWallOffsetMs(nowMonotonicMs);
        this.#held?.earliest.unmeasured.recordWallOffset(wallOffsetMs);
        this.#held?.latest.unmeasured.recordWallOffset(wallOffsetMs);
        this.#requestUnmeasured?.recordWallOffset(wallOffsetMs);
    }

    #readWallOffsetMs(nowMonotonicMs: number): number {
        return this.#dependencies.nowDeviceEpochMs() - nowMonotonicMs;
    }

    #readMonotonicMs(generation: number): number {
        const nowMonotonicMs = this.#dependencies.nowMonotonicMs();
        if (generation !== this.#generation || this.#closed || this.#fault !== undefined) {
            return nowMonotonicMs;
        }
        if (
            !Number.isFinite(nowMonotonicMs) || nowMonotonicMs < 0 ||
            (this.#lastMonotonicMs !== undefined && nowMonotonicMs < this.#lastMonotonicMs)
        ) {
            this.#recordDiscontinuity('Monotonic clock became invalid or moved backwards.');
        }
        this.#lastMonotonicMs = nowMonotonicMs;
        this.#recordUnmeasuredTime(nowMonotonicMs);
        return nowMonotonicMs;
    }

    #recordDiscontinuity(message: string): Either<BrowserServerClock.Failure, RemoteClockWindow> {
        this.#fault = { code: 'discontinuity', cause: new Error(message) };
        this.#held = undefined;
        return Either.ofLeft(this.#fault);
    }

    get #currentFailure(): BrowserServerClock.Failure | undefined {
        return this.#closed ? { code: 'closed', cause: new Error('Server clock is closed.') } : this.#fault;
    }

    #obsoleteAttempt(): Either<BrowserServerClock.Failure, RemoteClockWindow> {
        return Either.ofLeft({
            code: this.#closed ? 'closed' : 'invalidated',
            cause: new Error('Server clock acquisition no longer belongs to the active lifetime.')
        });
    }
}
