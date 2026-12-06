import type { Timers } from './timers.ts';

export namespace KeyedSerialRuns {
    /** How long one task holds its key: once that passes, the key's next task starts while this one still runs. */
    export interface HoldBound {
        readonly timers: Timers;
        readonly maxHoldMs: number;
    }

    /** One task's turn on its key, which it holds from its start until it settles or its hold bound passes. */
    export interface Turn {
        /** False once the task settled or its hold bound passed: the key's next task may run beside it. */
        holdsKey(): boolean;
    }
}

/**
 * Runs the tasks of one key one at a time, in the order they were given; the tasks of different keys run side by
 * side. A task's result, or its error, goes to its own caller, and an error does not stop its key. A key with nothing
 * left to run is forgotten, so what the runs keep is one promise per key that has a task waiting or running. With a
 * hold bound, a task that has not settled within it no longer holds its key, so one that never settles stops nothing;
 * its turn tells it so, for work it must only do while it holds the key.
 */
export class KeyedSerialRuns<K> {
    /** Per key, a promise that settles, and never rejects, when the last task given for it has run or held its bound. */
    private readonly tails = new Map<K, Promise<void>>();
    private readonly holdBound: KeyedSerialRuns.HoldBound | undefined;

    /** Without a hold bound a task holds its key until it settles. */
    constructor(holdBound?: KeyedSerialRuns.HoldBound) {
        this.holdBound = holdBound;
    }

    run<T>(key: K, task: (turn: KeyedSerialRuns.Turn) => T | Promise<T>): Promise<T> {
        const idle = this.whenIdle(key);
        let holdsKey = true;
        const ran = idle.then(() => task({ holdsKey: () => holdsKey }));
        // Registered after `task` on the same promise, so the hold is counted from the task's start; the turn ends
        // before the key's next task can start.
        const tail = idle.then(() => this.toHeld(ran)).then(() => {
            holdsKey = false;
        });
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
    private toHeld<T>(ran: Promise<T>): Promise<void> {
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
