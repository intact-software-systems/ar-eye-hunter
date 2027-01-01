import { RateLimiter } from '@shared/resilience/rate-limiter.ts';
import type { Timers } from '@shared/resilience/timers.ts';

const refillMs = 2000;
/** What a marker leaves of the budget, so that a drawing can start at once. */
const markerReserve = 16;

/**
 * How many messages a page sends to its room, so that the server refuses none. From one page the server takes 40 messages
 * or 512 KiB at once, then 20 or 256 KiB a second (docs/rallar-alm-limits.md, "Capacity"), and its answer to the rest does
 * not reach the shared document. Drawings and markers share this many at once, then 16 a second. The rest is for heartbeats
 * and commands.
 */
export class SendBudget {
    static readonly atOnce = 32;
    private readonly pace: RateLimiter;
    private readonly timers: Timers;
    constructor(timers: Timers) {
        this.timers = timers;
        this.pace = RateLimiter.initWithTs(refillMs, SendBudget.atOnce, timers.nowMs());
    }

    /** For what must arrive. */
    take(messages: number) {
        return this.pace.allowAt(this.timers.nowMs(), messages);
    }

    /** For one marker, which can wait: only what the drawing does not need, `unsaved` updates to resend included. */
    takeSpare(unsaved: number) {
        return this.pace.computeTokensAt(this.timers.nowMs()) > Math.max(markerReserve, unsaved) && this.take(1);
    }
}
