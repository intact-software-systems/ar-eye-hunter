export interface WaitLimits {
    /** The longest time without anything new. */
    readonly quietMs: number;
    readonly longestMs: number;
}

/** Waits for the shared drawing: on while updates of it arrive, but never beyond a total. */
export class ArrivalWait {
    private readonly startedAtMs: number;
    private newAtMs: number;
    private updates: number;
    constructor(nowMs: number, updates: number) {
        this.startedAtMs = nowMs;
        this.newAtMs = nowMs;
        this.updates = updates;
    }

    restartQuiet(nowMs: number) {
        this.newAtMs = nowMs;
    }

    /** `updates` is how many updates of the drawing the page has seen by now. */
    isOver(nowMs: number, updates: number, { quietMs, longestMs }: WaitLimits) {
        if (updates !== this.updates) {
            this.updates = updates;
            this.newAtMs = nowMs;
        }
        return nowMs - this.newAtMs >= quietMs || nowMs - this.startedAtMs >= longestMs;
    }
}
