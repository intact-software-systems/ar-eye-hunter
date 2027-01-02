import { jsonEquals } from '@shared/repository/state-utils.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';

/** Attempts what is due, one attempt at a time and ever less often, until an attempt succeeds or something else is due. */
export class DueAttempts<Due> {
    private readonly timers: Timers;
    private readonly attempt: (due: Due) => Promise<boolean>;
    private readonly retries = new FailureBackoff({ baseMs: 1_000, maxMs: 30_000 });
    private due: Due | null = null;
    private isInFlight = false;
    private cancelRetry = (): void => {};

    /** `attempt` answers whether it succeeded, and never rejects. */
    constructor(timers: Timers, attempt: (due: Due) => Promise<boolean>) {
        this.timers = timers;
        this.attempt = attempt;
    }

    isDue(due: Due): boolean {
        return jsonEquals(due, this.due);
    }

    /** Null once nothing is due. Something else than before is attempted at once, or after the attempt under way. */
    setDue(due: Due | null): void {
        if (jsonEquals(due, this.due)) {
            return;
        }
        this.due = due;
        this.retries.recordSuccess();
        this.cancelRetry();
        if (!this.isInFlight) {
            void this.attemptDue();
        }
    }

    private async attemptDue(): Promise<void> {
        const { due } = this;
        if (due === null) {
            return;
        }
        this.isInFlight = true;
        const isDone = await this.attempt(due);
        this.isInFlight = false;
        if (!this.isDue(due)) {
            void this.attemptDue();
        }
        else if (!isDone) {
            const nowMs = this.timers.nowMs();
            this.cancelRetry = this.timers.schedule(() => this.attemptDue(), this.retries.recordFailure(nowMs) - nowMs);
        }
    }
}
