export namespace BoundedTurnQueue {
    export interface Config {
        /** At most this many turns wait; one offered past it is refused. */
        readonly maxWaiting: number;
    }
}

/**
 * Turns handed to a runner while the queue is open, which the runner runs between its own steps: oldest first, each
 * after the one before it settled. A turn offered while the queue is closed, or past the bound, is refused, and its
 * caller runs the task itself. Closing starts every waiting turn at once, so none waits for a runner that will not
 * come back to the queue, and none is dropped.
 */
export class BoundedTurnQueue {
    private readonly maxWaiting: number;
    /** Each waiting turn's run, which settles its caller's answer and never rejects. */
    private readonly waiting: Array<() => Promise<void>> = [];
    private accepting = false;

    constructor(config: BoundedTurnQueue.Config) {
        if (!Number.isSafeInteger(config.maxWaiting) || config.maxWaiting < 1) {
            throw new RangeError('A bounded turn queue takes at least one turn');
        }
        this.maxWaiting = config.maxWaiting;
    }

    open(): void {
        this.accepting = true;
    }

    /** The task's answer once its turn ran, or undefined when the queue refused it and the caller runs it itself. */
    offer<T>(task: () => Promise<T>): Promise<T> | undefined {
        if (!this.accepting || this.waiting.length >= this.maxWaiting) {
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

    hasWaiting(): boolean {
        return this.waiting.length > 0;
    }

    /**
     * Runs the turns waiting when it is called, oldest first, each after the one before it settled, and answers whether
     * any ran. A turn offered meanwhile waits for the next call, so a runner's steps are not held off by arrivals.
     */
    async runWaiting(): Promise<boolean> {
        const count = this.waiting.length;
        for (let ran = 0; ran < count; ran += 1) {
            // A close during an earlier turn has started the rest.
            const turn = this.waiting.shift();
            if (turn === undefined) {
                break;
            }
            await turn();
        }
        return count > 0;
    }

    /** Refuses every later turn until the queue opens again, and starts every waiting turn at once. */
    close(): void {
        this.accepting = false;
        this.waiting.splice(0).forEach((turn) => void turn());
    }
}
