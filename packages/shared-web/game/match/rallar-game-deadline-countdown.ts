import { BROWSER_SERVER_CLOCK_POLICY } from '@shared-web/browser/connection/server-clock/browser-server-clock-policy.ts';
import type { RallarConnectionOperations } from '@shared-web/browser/rallar-connection-facade.ts';
import { computeCarriedRemoteClockWindow } from '@shared/resilience/remote-clock.ts';

export namespace RallarGameDeadlineCountdown {
    export interface Dependencies {
        /** The page's live server time; the `rallar` facade is one. */
        readonly serverClock: Pick<RallarConnectionOperations, 'deadlineAfter' | 'compareDeadline'>;
        /** Elapsed device time, as `performance.now` reads it; never the device's wall clock. */
        readonly nowMonotonicMs: () => number;
    }

    export interface Deadline {
        /** What the deadline ends, such as one round of one game; another key starts without a reading. */
        readonly key: string;
        readonly epochMs: number;
    }

    export interface Reading {
        /** Counted to the latest possible server time, so it is never too long. */
        readonly remainingMs: number;
        /** Every possible server time is at or after the deadline. */
        readonly isOver: boolean;
    }
}

interface ServerTimeReading {
    readonly latestEpochMs: number;
    readonly readAtMonotonicMs: number;
}

/**
 * Counts one deadline down by server time, and by elapsed device time since the last reading once the page has lost the
 * server time, as it does when its tab hides. The bounds widen by the clock's own error and drift allowance, so a
 * carried deadline is over late, never early; a device that sleeps makes it later still. A page that never knew the
 * server time under this key has no reading. It judges deadlines only: a presence lease needs the live server time.
 */
export class RallarGameDeadlineCountdown {
    readonly #dependencies: RallarGameDeadlineCountdown.Dependencies;
    #key: string | undefined;
    #last: ServerTimeReading | undefined;

    constructor(dependencies: RallarGameDeadlineCountdown.Dependencies) {
        this.#dependencies = dependencies;
    }

    read(deadline: RallarGameDeadlineCountdown.Deadline): RallarGameDeadlineCountdown.Reading | undefined {
        const { serverClock, nowMonotonicMs } = this.#dependencies;
        if (deadline.key !== this.#key) {
            this.#key = deadline.key;
            this.#last = undefined;
        }
        const latestEpochMs = serverClock.deadlineAfter(0);
        if (latestEpochMs !== undefined) {
            // Read after the server time, so the time carried on from here is never too much.
            this.#last = { latestEpochMs, readAtMonotonicMs: nowMonotonicMs() };
            return {
                remainingMs: deadline.epochMs - latestEpochMs,
                isOver: serverClock.compareDeadline(deadline.epochMs) === 'at-or-after'
            };
        }
        const carried = this.#last && computeCarriedRemoteClockWindow({
            ...this.#last,
            policy: BROWSER_SERVER_CLOCK_POLICY,
            nowMonotonicMs: nowMonotonicMs()
        });
        return carried && {
            remainingMs: deadline.epochMs - carried.latestEpochMs,
            isOver: carried.earliestEpochMs >= deadline.epochMs
        };
    }
}
