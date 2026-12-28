interface Mark {
    readonly atMs: number;
    readonly handedOverBytes: number;
}

/**
 * How long bytes handed to one native channel have been unsent. A native channel tells only how many are unsent, and a
 * burst that leaves at once looks the same there as a link that stands still. One mark on what was handed over tells
 * them apart: until the marked bytes have left, they have waited since the mark.
 */
export class RtcUnsentWait {
    #handedOverBytes = 0;
    #mark: Mark | undefined;

    recordHandOver(bytes: number, nowMs: number): void {
        this.#handedOverBytes += bytes;
        this.#mark ??= { atMs: nowMs, handedOverBytes: this.#handedOverBytes };
    }

    /** Zero when nothing waits, and when the marked bytes left since the last read: the rest is marked now. */
    readMs(unsentBytes: number, nowMs: number): number {
        const mark = this.#mark;
        if (mark === undefined) {
            return 0;
        }
        if (this.#handedOverBytes - unsentBytes < mark.handedOverBytes) {
            return nowMs - mark.atMs;
        }
        this.#mark = unsentBytes > 0 ? { atMs: nowMs, handedOverBytes: this.#handedOverBytes } : undefined;
        return 0;
    }
}
