import type { Timers } from '../../resilience/timers.ts';

/**
 * How long any one step of the runner that is not running turns -- a claim with its successor claim, an expedited
 * claim, the finalize sweep and selection, or the release flush -- may hold the turns waiting before they run at once.
 * It bounds each step, not a turn's wait in all: a chain of steps can hold a turn for a multiple of it. The slowest single claim measured on a slow runner, a repair-hint claim of
 * 2.4 s, finishes inside it, so turns run beside a batch only behind an outlier claim.
 */
export const AL_WORK_TURN_MAX_WAIT_MS = 3_000;

export namespace ALWorkTurnQueue {
    export interface Config {
        /** At most this many turns wait; one offered past it is refused. */
        readonly maxWaiting: number;
        /** How long one step of the runner may hold the waiting turns. */
        readonly maxWaitMs: number;
        readonly timers: Pick<Timers, 'schedule'>;
    }
}

/**
 * Turns handed to a runner while the queue is open, which the runner runs between its own steps: oldest first, each
 * after the one before it settled. A turn offered while the queue is closed, or past the bound, is refused, and its
 * caller runs the task itself. A step of the runner that outlasts `maxWaitMs` starts every waiting turn at once, and
 * the queue refuses turns until the runner's next step or its return to the queue; time the runner spends running
 * turns counts toward no bound, so a turn never leaves for waiting behind other turns. Closing starts every waiting
 * turn at once, so none waits for a runner that will not come back to the queue. Each turn runs once.
 */
export class ALWorkTurnQueue {
    private readonly config: ALWorkTurnQueue.Config;
    /** Each waiting turn's run, which settles its caller's answer and never rejects. */
    private readonly waiting: Array<() => Promise<void>> = [];
    private accepting = false;
    /** Set when the runner's step outlasted the bound; cleared by its next step or its return to the queue. */
    private overdue = false;
    private cancelStepBound: () => void = () => {};

    constructor(config: ALWorkTurnQueue.Config) {
        if (!Number.isSafeInteger(config.maxWaiting) || config.maxWaiting < 1) {
            throw new RangeError('A bounded turn queue takes at least one turn');
        }
        this.config = config;
    }

    /** Takes turns from now on; the runner's first step, the one opening, is bounded. */
    open(): void {
        this.accepting = true;
        this.startStep();
    }

    /** The runner starts a step that is not running turns: the bound counts from here. A closed queue arms nothing. */
    startStep(): void {
        if (!this.accepting) {
            return;
        }
        this.cancelStepBound();
        this.overdue = false;
        this.cancelStepBound = this.config.timers.schedule(() => this.releaseOverdue(), this.config.maxWaitMs);
    }

    /** The task's answer once its turn ran, or undefined when the queue refused it and the caller runs it itself. */
    offer<T>(task: () => Promise<T>): Promise<T> | undefined {
        if (!this.accepting || this.overdue || this.waiting.length >= this.config.maxWaiting) {
            return undefined;
        }
        const { promise, resolve, reject } = Promise.withResolvers<T>();
        this.waiting.push(async () => {
            try {
                resolve(await task());
            }
            catch (error) {
                reject(error);
            }
        });
        return promise;
    }

    /**
     * The runner is back at the queue: runs the turns waiting when it is called, oldest first, each after the one before
     * it settled, and answers whether any ran. A turn offered meanwhile waits for the next call, so a runner's steps are
     * not held off by arrivals; the runner's next step, which holds that turn, is bounded from the moment these end.
     */
    async runWaiting(): Promise<boolean> {
        this.cancelStepBound();
        this.overdue = false;
        const count = this.waiting.length;
        for (let ran = 0; ran < count; ran += 1) {
            // A close during an earlier turn has started the rest.
            const turn = this.waiting.shift();
            if (turn === undefined) {
                break;
            }
            await turn();
        }
        this.startStep();
        return count > 0;
    }

    /** Refuses every later turn until the queue opens again, and starts every waiting turn at once. */
    close(): void {
        this.accepting = false;
        this.cancelStepBound();
        this.startAllWaiting();
    }

    private releaseOverdue(): void {
        this.overdue = true;
        this.startAllWaiting();
    }

    /** Each turn leaves the queue before it starts, so it runs once. */
    private startAllWaiting(): void {
        this.waiting.splice(0).forEach((turn) => void turn());
    }
}
