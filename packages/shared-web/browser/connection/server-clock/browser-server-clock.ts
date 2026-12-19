import type { PlatformBuild } from '@shared/api/api-config.ts';
import { Command, CommandTimedOutError } from '@shared/cache/Command.ts';
import { Either } from '@shared/resilience/Either.ts';
import {
    computeRemoteClockRemainingAgeMs,
    computeRemoteClockWindow,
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

    /** Hears the server's build from each observation the clock adopts. */
    export type ServerBuildSink = (build: PlatformBuild | null) => void;

    export interface Dependencies extends ServerClockSampleDependencies {
        readonly serverBuildSink: ServerBuildSink;
    }
}

export class BrowserServerClock {
    readonly #config: BrowserServerClock.Config;
    readonly #dependencies: BrowserServerClock.Dependencies;
    readonly #flights = new SingleFlight<number, Either<BrowserServerClock.Failure, RemoteClockWindow>>();
    #generation = 0;
    #closed = false;
    #observation: ServerClockSample | undefined;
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
        const observation = this.#observation;
        if (observation === undefined) {
            return 0;
        }
        const nowMonotonicMs = this.#dependencies.nowMonotonicMs();
        return Math.max(
            0,
            computeRemoteClockRemainingAgeMs({ observation, policy: this.#config.policy, nowMonotonicMs })
        );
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
        this.#observation = undefined;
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
        const command = this.#createSampleCommand(generation, sample, controller);
        try {
            const result = await command.run();
            if (this.#closed || generation !== this.#generation) {
                return this.#obsoleteAttempt();
            }
            return result.fold<Either<BrowserServerClock.Failure, RemoteClockWindow>>(
                (failure) => Either.ofLeft(failure),
                (observation) =>
                    this.#adoptObservation(observation).mapLeft((failure) => ({
                        ...failure,
                        roundTripMs: observation.responseReceivedAtMonotonicMs - observation.requestStartedAtMonotonicMs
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

    #adoptObservation(observation: ServerClockSample): Either<BrowserServerClock.Failure, RemoteClockWindow> {
        const nowMonotonicMs = this.#readMonotonicMs(this.#generation);
        const previous = this.#readCurrentWindow(nowMonotonicMs);
        if (previous.left !== undefined && previous.left.code !== 'unavailable') {
            return Either.ofLeft(previous.left);
        }
        const candidate = computeRemoteClockWindow({ observation, policy: this.#config.policy, nowMonotonicMs });
        if (candidate.left !== undefined) {
            return Either.ofLeft({
                code: 'invalid-observation',
                cause: new TransientClockError(candidate.left.join(' '))
            });
        }
        const next = candidate.right!;
        if (
            previous.right !== undefined &&
            (next.earliestEpochMs > previous.right.latestEpochMs ||
                next.latestEpochMs < previous.right.earliestEpochMs)
        ) {
            return this.#recordDiscontinuity('Server clock observations no longer overlap.');
        }
        this.#observation = observation;
        this.#dependencies.serverBuildSink(observation.serverBuild);
        return Either.ofRight(next);
    }

    #readCurrentWindow(nowMonotonicMs: number): Either<BrowserServerClock.Failure, RemoteClockWindow> {
        const failure = this.#currentFailure;
        if (failure) {
            return Either.ofLeft(failure);
        }
        if (this.#observation === undefined) {
            return Either.ofLeft({ code: 'unavailable', cause: new Error('No server clock observation.') });
        }
        const window = computeRemoteClockWindow({
            observation: this.#observation,
            policy: this.#config.policy,
            nowMonotonicMs
        });
        if (window.left !== undefined) {
            return this.#recordDiscontinuity(window.left.join(' '));
        }
        return Either.ofRight(window.right!);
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
        return nowMonotonicMs;
    }

    #recordDiscontinuity(message: string): Either<BrowserServerClock.Failure, RemoteClockWindow> {
        this.#fault = { code: 'discontinuity', cause: new Error(message) };
        this.#observation = undefined;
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
