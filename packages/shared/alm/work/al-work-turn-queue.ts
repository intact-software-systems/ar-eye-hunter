import type { Timers } from '../../resilience/timers.ts';

/**
 * How long a turn waits unstarted before it leaves the queue and runs at once. The slowest single claim measured on a
 * slow runner, a repair-hint claim of 2.4 s, finishes inside it, so a turn runs beside a batch only behind an outlier
 * claim.
 */
export const AL_WORK_TURN_MAX_WAIT_MS = 3_000;

export namespace ALWorkTurnQueue {
    export interface Config {
        /** At most this many turns wait; one offered past it is refused. */
        readonly maxWaiting: number;
        /** A turn that waited this long unstarted runs at once. */
        readonly maxWaitMs: number;
        readonly timers: Pick<Timers, 'schedule'>;
    }
}

/** One waiting turn: its run, which settles its caller's answer and never rejects, and the cancel of its wait bound. */
interface ALWorkWaitingTurn {
    readonly run: () => Promise<void>;
    cancelWaitBound: () => void;
}

/**
 * Turns handed to a runner while the queue is open, which the runner runs between its own steps: oldest first, each
 * after the one before it settled. A turn offered while the queue is closed, or past the bound, is refused, and its
 * caller runs the task itself. A turn that waited `maxWaitMs` unstarted leaves the queue and runs at once, beside the
 * runner. Closing starts every waiting turn at once, so none waits for a runner that will not come back to the queue,
 * and none is dropped. Each turn runs once: a turn leaves the queue before it starts.
 */
export class ALWorkTurnQueue {
    private readonly config: ALWorkTurnQueue.Config;
    private readonly waiting: ALWorkWaitingTurn[] = [];
    private accepting = false;

    constructor(config: ALWorkTurnQueue.Config) {
        if (!Number.isSafeInteger(config.maxWaiting) || config.maxWaiting < 1) {
            throw new RangeError('A bounded turn queue takes at least one turn');
        }
        this.config = config;
    }

    open(): void {
        this.accepting = true;
    }

    /** The task's answer once its turn ran, or undefined when the queue refused it and the caller runs it itself. */
    offer<T>(task: () => Promise<T>): Promise<T> | undefined {
        if (!this.accepting || this.waiting.length >= this.config.maxWaiting) {
            return undefined;
        }
        const { promise, resolve, reject } = Promise.withResolvers<T>();
        const turn: ALWorkWaitingTurn = {
            run: async () => {
                try {
                    resolve(await task());
                }
                catch (error) {
                    reject(error);
                }
            },
            cancelWaitBound: () => {}
        };
        this.waiting.push(turn);
        turn.cancelWaitBound = this.config.timers.schedule(() => void this.start(turn), this.config.maxWaitMs);
        return promise;
    }

    hasWaiting(): boolean {
        return this.waiting.length > 0;
    }

    /**
     * Runs the turns waiting when it is called, oldest first, each after the one before it settled, and answers whether
     * any ran. A turn offered meanwhile waits for the next call, so a runner's steps are not held off by arrivals.
     */
    async runWaiting(): Promise<boolean> {
        const turns = [...this.waiting];
        for (const turn of turns) {
            // A close or the wait bound may have started it during an earlier turn.
            await this.start(turn);
        }
        return turns.length > 0;
    }

    /** Refuses every later turn until the queue opens again, and starts every waiting turn at once. */
    close(): void {
        this.accepting = false;
        [...this.waiting].forEach((turn) => void this.start(turn));
    }

    /** Takes the turn out of the queue and runs it, unless it already left. */
    private async start(turn: ALWorkWaitingTurn): Promise<void> {
        const index = this.waiting.indexOf(turn);
        if (index === -1) {
            return;
        }
        this.waiting.splice(index, 1);
        turn.cancelWaitBound();
        await turn.run();
    }
}
