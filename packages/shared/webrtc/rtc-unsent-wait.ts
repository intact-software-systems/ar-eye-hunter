/** What passes between two looks counts for so long at most: a page that stalled has not learned what left meanwhile. */
const LOOK_GAP_LIMIT_MS = 250;

/**
 * How long bytes handed to one native channel have been unsent, in time the page looked at it. A native channel tells
 * only how many are unsent, and a burst that leaves at once looks the same there as a link that stands still. One mark
 * on what was handed over tells them apart: until the marked bytes have left, they wait.
 */
export class RtcUnsentWait {
    #handedOverBytes = 0;
    /** What had been handed over at the mark; undefined while nothing waits. */
    #markedBytes: number | undefined;
    #waitedMs = 0;
    #lookedAtMs = 0;

    /** A hand-over is a look too, at what was unsent before it. */
    recordHandOver(bytes: number, unsentBeforeBytes: number, nowMs: number): void {
        this.#look(unsentBeforeBytes, nowMs);
        this.#handedOverBytes += bytes;
        this.#markedBytes ??= this.#handedOverBytes;
    }

    /** Zero when nothing waits, and when the marked bytes left since the last look: the rest is marked now. */
    readMs(unsentBytes: number, nowMs: number): number {
        this.#look(unsentBytes, nowMs);
        return this.#waitedMs;
    }

    #look(unsentBytes: number, nowMs: number): void {
        if (this.#markedBytes !== undefined && this.#handedOverBytes - unsentBytes < this.#markedBytes) {
            // The device's clock can be set back.
            this.#waitedMs += Math.min(Math.max(nowMs - this.#lookedAtMs, 0), LOOK_GAP_LIMIT_MS);
        }
        else {
            this.#waitedMs = 0;
            this.#markedBytes = unsentBytes > 0 ? this.#handedOverBytes : undefined;
        }
        this.#lookedAtMs = nowMs;
    }
}
