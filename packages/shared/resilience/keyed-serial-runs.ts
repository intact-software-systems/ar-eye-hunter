import type { Timers } from './timers.ts';

export namespace KeyedSerialRuns {
    /** How long one task holds its key: once that passes, the key's next task starts while this one still runs. */
    export interface HoldBound {
        readonly timers: Timers;
        readonly maxHoldMs: number;
    }
}

/**
 * Runs the tasks of one key one at a time, in the order they were given; the tasks of different keys run side by
 * side. A task's result, or its error, goes to its own caller, and an error does not stop its key. A key with nothing
 * left to run is forgotten, so what the runs keep is one promise per key that has a task waiting or running. With a
 * hold bound, a task that has not settled within it no longer holds its key, so one that never settles stops nothing.
 */
export class KeyedSerialRuns<K> {
    /** Per key, a promise that settles, and never rejects, when the last task given for it has run or held its bound. */
    private readonly tails = new Map<K, Promise<void>>();
    private readonly holdBound: KeyedSerialRuns.HoldBound | undefined;

    /** Without a hold bound a task holds its key until it settles. */
    constructor(holdBound?: KeyedSerialRuns.HoldBound) {
        this.holdBound = holdBound;
    }

    run<T>(key: K, task: () => T | Promise<T>): Promise<T> {
        const idle = this.whenIdle(key);
        const ran = idle.then(task);
        // Registered after `task` on the same promise, so the hold is counted from the task's start.
        const tail = idle.then(() => this.toHeld(ran));
        this.tails.set(key, tail);
        void tail.then(() => {
            if (this.tails.get(key) === tail) {
                this.tails.delete(key);
            }
        });
        return ran;
    }

    /** Settles when everything given for the key so far has run or held its bound; at once for a key with nothing to run. */
    whenIdle(key: K): Promise<void> {
        return this.tails.get(key) ?? Promise.resolve();
    }

    /** Settles, never rejecting, when the task settles or its hold bound passes, whichever comes first. */
    private toHeld(ran: Promise<unknown>): Promise<void> {
        const settled = ran.then(ignoreOutcome, ignoreOutcome);
        if (this.holdBound === undefined) {
            return settled;
        }
        const { timers, maxHoldMs } = this.holdBound;
        return new Promise((resolve) => {
            const cancel = timers.schedule(resolve, maxHoldMs);
            void settled.then(() => {
                cancel();
                resolve();
            });
        });
    }
}

function ignoreOutcome(): void {}
