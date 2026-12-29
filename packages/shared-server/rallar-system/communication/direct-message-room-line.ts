import type { Timers } from '@shared/resilience/timers.ts';

interface WaitingMessage {
    /** By the clock of the line's timers. */
    readonly leavesAtMs: number;
    readonly leave: (reason: DirectMessageRoomLine.Reason) => void;
}

export namespace DirectMessageRoomLine {
    /** Why a message left the line: the read ended, or its own time was up first. */
    export type Reason = 'read-ended' | 'expired';
}

/** The messages that wait for one read of one room. One timer, set for whichever leaves next, lets each go in time. */
export class DirectMessageRoomLine {
    readonly #timers: Timers;
    readonly #waiting = new Set<WaitingMessage>();
    #alarm: Readonly<{ atMs: number; cancel: () => void; }> | undefined;

    constructor(timers: Timers) {
        this.#timers = timers;
    }

    isEmpty(): boolean {
        return this.#waiting.size === 0;
    }

    /** Settles when the read has ended, or after `maxWaitMs` when that comes first. */
    wait(maxWaitMs: number): Promise<DirectMessageRoomLine.Reason> {
        return new Promise((leave) => {
            const leavesAtMs = this.#timers.nowMs() + maxWaitMs;
            this.#waiting.add({ leavesAtMs, leave });
            this.#setAlarm(leavesAtMs);
        });
    }

    /** Lets go all that wait, in the order they came. */
    endRead(): void {
        this.#alarm?.cancel();
        this.#waiting.forEach(({ leave }) => leave('read-ended'));
        this.#waiting.clear();
    }

    #setAlarm(atMs: number): void {
        if (this.#alarm !== undefined && this.#alarm.atMs <= atMs) {
            return;
        }
        this.#alarm?.cancel();
        const cancel = this.#timers.schedule(() => this.#letExpiredLeave(), atMs - this.#timers.nowMs());
        this.#alarm = { atMs, cancel };
    }

    #letExpiredLeave(): void {
        this.#alarm = undefined;
        const nowMs = this.#timers.nowMs();
        let nextAtMs = Infinity;
        for (const message of this.#waiting) {
            if (message.leavesAtMs <= nowMs) {
                this.#waiting.delete(message);
                message.leave('expired');
            }
            else {
                nextAtMs = Math.min(nextAtMs, message.leavesAtMs);
            }
        }
        if (nextAtMs !== Infinity) {
            this.#setAlarm(nextAtMs);
        }
    }
}
