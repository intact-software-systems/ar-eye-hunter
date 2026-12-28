interface VirtualTask {
    readonly atMs: number;
    /** Tasks due at the same time run in the order they were scheduled. */
    readonly order: number;
    run: (() => void) | undefined;
}

/**
 * The one clock of a simulated room. Time stands still while code runs and jumps to the next scheduled task, so a run
 * depends on its seed and not on the machine. After each task every promise that can settle does so before the next.
 */
export class VirtualClock {
    private readonly heap: VirtualTask[] = [];
    private scheduled = 0;
    private currentMs: number;
    /** How many tasks have run; two runs of one seed agree on it. */
    taskCount = 0;
    private tellSettled: (() => void) | undefined;

    constructor(startAtMs: number) {
        this.currentMs = startAtMs;
    }

    nowMs(): number {
        return this.currentMs;
    }

    /** Runs `run` after `delayMs`, and answers how to cancel it. */
    schedule(delayMs: number, run: () => void): () => void {
        return this.scheduleAt(this.currentMs + Math.max(0, delayMs), run);
    }

    /** The same at a set time: a delay added to the present time may round to another one. */
    scheduleAt(atMs: number, run: () => void): () => void {
        this.scheduled += 1;
        const task: VirtualTask = { atMs, order: this.scheduled, run };
        this.push(task);
        return () => {
            task.run = undefined;
        };
    }

    /** Calls `tell` once, when the running task and all promises it left are done. */
    whenTaskSettled(tell: () => void): void {
        this.tellSettled = tell;
    }

    /** Runs every task due by `untilMs`, then stands there. */
    async runUntil(untilMs: number): Promise<void> {
        await settlePromises();
        while (this.heap.length > 0 && this.heap[0]!.atMs <= untilMs) {
            await this.runNext();
        }
        this.currentMs = Math.max(this.currentMs, untilMs);
    }

    /** Runs tasks until `work` settles; fails when it does not within `longestMs`. */
    async runUntilSettled<T>(work: Promise<T>, longestMs: number): Promise<T> {
        let settled = false;
        const settle = () => settled = true;
        work.then(settle, settle);
        const deadlineAtMs = this.currentMs + longestMs;
        await settlePromises();
        while (!settled) {
            if (this.heap.length === 0 || this.heap[0]!.atMs > deadlineAtMs) {
                throw new Error(`Nothing settled the work within ${longestMs} ms of virtual time`);
            }
            await this.runNext();
        }
        return await work;
    }

    private async runNext(): Promise<void> {
        const task = this.pop();
        if (task.run !== undefined) {
            this.currentMs = Math.max(this.currentMs, task.atMs);
            this.taskCount += 1;
            task.run();
            await settlePromises();
            const { tellSettled } = this;
            this.tellSettled = undefined;
            tellSettled?.();
        }
    }

    private push(task: VirtualTask): void {
        const { heap } = this;
        let index = heap.length;
        heap.push(task);
        while (index > 0) {
            const parent = (index - 1) >> 1;
            if (!isBefore(task, heap[parent]!)) {
                break;
            }
            heap[index] = heap[parent]!;
            index = parent;
        }
        heap[index] = task;
    }

    private pop(): VirtualTask {
        const { heap } = this;
        const first = heap[0]!;
        const last = heap.pop()!;
        if (heap.length === 0) {
            return first;
        }
        let index = 0;
        for (;;) {
            const left = 2 * index + 1;
            if (left >= heap.length) {
                break;
            }
            const child = left + 1 < heap.length && isBefore(heap[left + 1]!, heap[left]!) ? left + 1 : left;
            if (!isBefore(heap[child]!, last)) {
                break;
            }
            heap[index] = heap[child]!;
            index = child;
        }
        heap[index] = last;
        return first;
    }
}

function isBefore(left: VirtualTask, right: VirtualTask): boolean {
    return left.atMs < right.atMs || (left.atMs === right.atMs && left.order < right.order);
}

/** Node runs an immediate only when no promise job is left. */
async function settlePromises(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
}
