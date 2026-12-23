import type { BrowserPageLifecycleFlush } from '@shared-web/browser/al-runtime/browser-page-lifecycle-flush.ts';
import { Either } from '@shared/resilience/Either.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { RemoteClockWindow } from '@shared/resilience/remote-clock.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import type { BrowserServerClock } from './browser-server-clock.ts';

export namespace BrowserServerClockSession {
    /** The acquired clock lifetime handed to transport and message consumers. */
    export interface Port {
        readonly signal: AbortSignal;
        readWindow(): Either<BrowserServerClock.Failure, RemoteClockWindow>;
        /** Work bookkeeping only; freezes at the last calibrated bound when authority ends. */
        readWorkEpochMs(): number;
        close(reason?: Error): Promise<void>;
    }

    export interface RenewalFailure {
        readonly code: BrowserServerClock.Failure['code'];
        /** Undefined unless a sample answered with an observation the clock then refused: nothing else measures one. */
        readonly roundTripMs: number | undefined;
        /** Zero once the clock holds no valid observation (expired, or a fault dropped it); the close says which. */
        readonly remainingAgeMs: number;
    }

    export interface FailedRenewal extends BrowserServerClock.Failure {
        /** Why the lifetime ends with this failure, whatever reading the clock still holds; absent while it goes on. */
        readonly endsLifetime?: Error;
    }

    export type RenewalFailureSink = (failure: RenewalFailure) => void;

    export interface Input {
        readonly clock: BrowserServerClock;
        readonly timers: Timers;
        readonly page: BrowserPageLifecycleFlush.Page;
        readonly refreshIntervalMs: number;
        /** The waits between failed acquisitions or renewals; renewals must fit the validity the interval leaves. */
        readonly retryBackoff: FailureBackoff.Config;
        /** Counts the first sample: a busy browser can exceed the precision bound or time out on several. */
        readonly acquisitionAttempts: number;
        readonly renewClock: () => Promise<Either<FailedRenewal, RemoteClockWindow>>;
        readonly renewalDiagnostics: RenewalFailureSink;
    }
}

export class BrowserServerClockSession {
    readonly #input: BrowserServerClockSession.Input;
    readonly #lifetime = new AbortController();
    readonly #startup = new SingleFlight<number, Either<BrowserServerClock.Failure, RemoteClockWindow>>();
    readonly #acquisitionBackoff: FailureBackoff;
    #stopRefresh: (() => void) | undefined;
    #lastWorkEpochMs: number | undefined;

    constructor(input: BrowserServerClockSession.Input) {
        if (!Number.isFinite(input.refreshIntervalMs) || input.refreshIntervalMs <= 0) {
            throw new RangeError('Server clock refresh interval must be positive and finite.');
        }
        if (!Number.isInteger(input.acquisitionAttempts) || input.acquisitionAttempts < 1) {
            throw new RangeError('Server clock acquisition needs a whole number of attempts, at least one.');
        }
        // Also validates the retry backoff the renewal loop uses.
        this.#acquisitionBackoff = new FailureBackoff(input.retryBackoff);
        this.#input = input;
    }

    get signal(): AbortSignal {
        return this.#lifetime.signal;
    }

    start(): Promise<Either<BrowserServerClock.Failure, RemoteClockWindow>> {
        return this.#startup.run(0, () => this.#start());
    }

    readWindow(): Either<BrowserServerClock.Failure, RemoteClockWindow> {
        if (this.signal.aborted) {
            return Either.ofLeft({ code: 'closed', cause: new Error('Server clock connection lifetime ended.') });
        }
        const available = this.#input.clock.readWindow();
        if (available.right !== undefined) {
            this.#lastWorkEpochMs = available.right.latestEpochMs;
        }
        if (available.left !== undefined && this.#stopRefresh !== undefined) {
            void this.close(available.left.cause);
        }
        return available;
    }

    /** Never authorizes a message. Retirement keeps the last observation so already-owned work can release. */
    readWorkEpochMs(): number {
        if (!this.signal.aborted) {
            const available = this.readWindow();
            if (available.left !== undefined && this.#lastWorkEpochMs === undefined) {
                throw available.left.cause;
            }
        }
        if (this.#lastWorkEpochMs === undefined) {
            throw new Error('Work timing requires an acquired server clock.');
        }
        return this.#lastWorkEpochMs;
    }

    async close(reason = new Error('Server clock connection lifetime ended.')): Promise<void> {
        this.#stopRefresh?.();
        this.#stopRefresh = undefined;
        this.#lifetime.abort(reason);
        await this.#input.clock.close();
    }

    async #start(): Promise<Either<BrowserServerClock.Failure, RemoteClockWindow>> {
        if (this.signal.aborted || this.#stopRefresh !== undefined) {
            return this.readWindow();
        }
        this.#listenForSuspension();
        if (this.#input.page.document?.visibilityState === 'hidden') {
            await this.close(new Error('Cannot calibrate a hidden browser connection.'));
            return this.#input.clock.readWindow();
        }
        const acquired = await this.#acquire();
        if (this.signal.aborted) {
            return this.#input.clock.readWindow();
        }
        if (acquired.left !== undefined) {
            await this.close(acquired.left.cause);
            return acquired;
        }
        this.#lastWorkEpochMs = acquired.right!.latestEpochMs;
        this.#stopRefresh = startRepeating({
            timers: this.#input.timers,
            intervalMs: this.#input.refreshIntervalMs,
            firstRun: 'after-interval',
            retryBackoff: this.#input.retryBackoff,
            run: () => this.#refresh()
        });
        return acquired;
    }

    async #acquire(): Promise<Either<BrowserServerClock.Failure, RemoteClockWindow>> {
        const { clock, timers } = this.#input;
        let acquired = await clock.refresh();
        for (let attempt = 1; attempt < this.#input.acquisitionAttempts && isRetryable(acquired); attempt += 1) {
            const nowMs = timers.nowMs();
            await this.#wait(this.#acquisitionBackoff.recordFailure(nowMs) - nowMs);
            if (this.signal.aborted) {
                return acquired;
            }
            acquired = await clock.refresh();
        }
        return acquired;
    }

    /** Ends early when the lifetime ends. */
    #wait(delayMs: number): Promise<void> {
        if (this.signal.aborted) {
            return Promise.resolve();
        }
        return new Promise((resolve) => {
            const stop = (): void => {
                cancel();
                this.signal.removeEventListener('abort', stop);
                resolve();
            };
            const cancel = this.#input.timers.schedule(stop, delayMs);
            this.signal.addEventListener('abort', stop, { once: true });
        });
    }

    #listenForSuspension(): void {
        const { document, window } = this.#input.page;
        const options = { signal: this.signal };
        const suspend = (): void => {
            void this.close(new Error('Browser page suspension invalidated its server clock.'));
        };
        document?.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                suspend();
            }
        }, options);
        document?.addEventListener('freeze', suspend, options);
        window?.addEventListener('pagehide', suspend, options);
    }

    async #refresh(): Promise<void> {
        if (this.signal.aborted) {
            return;
        }
        const result = await this.#input.renewClock();
        if (this.signal.aborted) {
            return;
        }
        const held = this.readWindow().right !== undefined;
        if (result.left === undefined) {
            return;
        }
        const { code, roundTripMs, endsLifetime } = result.left;
        const remainingAgeMs = this.#input.clock.readRemainingAgeMs();
        if (endsLifetime !== undefined) {
            void this.close(endsLifetime);
        }
        this.#input.renewalDiagnostics({ code, roundTripMs, remainingAgeMs });
        if (held) {
            throw result.left.cause;
        }
    }
}

function isRetryable(acquired: Either<BrowserServerClock.Failure, RemoteClockWindow>): boolean {
    return acquired.left?.code === 'invalid-observation' || acquired.left?.code === 'timeout';
}

/** Expiry decisions use the latest possible server time; unavailable calibration cannot authorize work. */
export function readBrowserServerExpiryEpochMs(clock: Pick<BrowserServerClockSession.Port, 'readWindow'>): number {
    return clock.readWindow().fold(
        (failure) => {
            throw failure.cause;
        },
        (window) => window.latestEpochMs
    );
}

/** Creation cannot be future-dated relative to the server receiving the new fact. */
export function readBrowserServerCreationEpochMs(clock: Pick<BrowserServerClockSession.Port, 'readWindow'>): number {
    return clock.readWindow().fold(
        (failure) => {
            throw failure.cause;
        },
        (window) => window.earliestEpochMs
    );
}

export interface BrowserServerMessageTimes {
    readonly createdAtEpochMs: number;
    readonly ttlStartsAtEpochMs: number;
}

/** One reading for both, so a message has its whole lifetime left under this page's own expiry decisions. */
export function readBrowserServerMessageTimes(
    clock: Pick<BrowserServerClockSession.Port, 'readWindow'>
): BrowserServerMessageTimes {
    return clock.readWindow().fold(
        (failure) => {
            throw failure.cause;
        },
        (window) => ({ createdAtEpochMs: window.earliestEpochMs, ttlStartsAtEpochMs: window.latestEpochMs })
    );
}
