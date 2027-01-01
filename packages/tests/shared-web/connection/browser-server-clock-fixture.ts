import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import type { BrowserServerClock } from '@shared-web/browser/connection/server-clock/browser-server-clock.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { RemoteClockWindow } from '@shared/resilience/remote-clock.ts';

/** Answers in a row that a page drawing 2 to 3 frames a second got: most over 500 ms, some over the limit. */
export const BUSY_PAGE_ANSWERS_MS = [1_214, 1_220, 3_264, 707, 539, 556, 850, 610, 732, 4_846, 580, 8_102, 690, 523];

/** An already-acquired clock port for tests whose middleware acquisition is replaced at its owned boundary. */
class BrowserServerClockFixture implements BrowserServerClockSession.Port {
    readonly #lifetime = new AbortController();
    readonly #nowMs: () => number;
    #lastWorkEpochMs: number;

    constructor(nowMs: () => number, initialEpochMs: number) {
        this.#nowMs = nowMs;
        this.#lastWorkEpochMs = initialEpochMs;
    }

    get signal(): AbortSignal {
        return this.#lifetime.signal;
    }

    readWindow(): Either<BrowserServerClock.Failure, RemoteClockWindow> {
        if (this.signal.aborted) {
            return Either.ofLeft({ code: 'closed', cause: new Error('Test connection clock ended.') });
        }
        const nowMs = this.readWorkEpochMs();
        return Either.ofRight({ earliestEpochMs: nowMs, latestEpochMs: nowMs });
    }

    readWorkEpochMs(): number {
        if (!this.signal.aborted) {
            this.#lastWorkEpochMs = this.#nowMs();
        }
        return this.#lastWorkEpochMs;
    }

    keepLastReadingFor(work: () => Promise<void> | undefined): Promise<void> | undefined {
        return work();
    }

    async close(reason = new Error('Test connection clock ended.')): Promise<void> {
        this.#lifetime.abort(reason);
    }
}

export function createDefaultBrowserServerClockFixture(nowMs: () => number = Date.now): BrowserServerClockSession.Port {
    return new BrowserServerClockFixture(nowMs, 0);
}
