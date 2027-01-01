import type { BrowserPageLifecycleFlush } from '@shared-web/browser/al-runtime/browser-page-lifecycle-flush.ts';
import { Either } from '@shared/resilience/Either.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { RemoteClockWindow } from '@shared/resilience/remote-clock.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import type { BrowserServerClock } from './browser-server-clock.ts';
import { listenForPageSuspension } from './listen-for-page-suspension.ts';

export namespace BrowserServerClockSession {
    /** The acquired clock lifetime handed to transport and message consumers. */
    export interface Port {
        readonly signal: AbortSignal;
        readWindow(): Either<BrowserServerClock.Failure, RemoteClockWindow>;
        /** Work bookkeeping only; freezes at the last calibrated bound when authority ends. */
        readWorkEpochMs(): number;
        /** Once the clock has ended, its last reading still authorizes until what `work` answers settles. */
        keepLastReadingFor(work: () => Promise<void> | undefined): Promise<void> | undefined;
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
    #lastWindow: RemoteClockWindow | undefined;
    /** How many that still go by the last reading. */
    #lastReadingUses = 0;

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
            return this.#lastReadingUses > 0 && this.#lastWindow !== undefined
                ? Either.ofRight(this.#lastWindow)
                : Either.ofLeft({ code: 'closed', cause: new Error('Server clock connection lifetime ended.') });
        }
        const available = this.#input.clock.readWindow();
        if (available.right !== undefined) {
            this.#lastWindow = available.right;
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
            if (available.left !== undefined && this.#lastWindow === undefined) {
                throw available.left.cause;
            }
        }
        if (this.#lastWindow === undefined) {
            throw new Error('Work timing requires an acquired server clock.');
        }
        return this.#lastWindow.latestEpochMs;
    }

    /** What a page says last is signed after its clock ended, and takes milliseconds. */
    keepLastReadingFor(work: () => Promise<void> | undefined): Promise<void> | undefined {
        this.#lastReadingUses += 1;
        let working: Promise<void> | undefined;
        try {
            working = work()?.finally(() => {
                this.#lastReadingUses -= 1;
            });
            return working;
        }
        finally {
            if (working === undefined) {
                this.#lastReadingUses -= 1;
            }
        }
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
        listenForPageSuspension(
            this.#input.page,
            () => void this.close(new Error('Browser page suspension invalidated its server clock.')),
            { signal: this.signal }
        );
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
        this.#lastWindow = acquired.right!;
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
