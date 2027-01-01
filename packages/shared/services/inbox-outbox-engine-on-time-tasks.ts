interface OnTimeTask {
    readonly run: () => Promise<void>;
    readyAtMs: number | undefined;
    isRunning: boolean;
}

export namespace InboxOutboxEngineOnTimeTasks {
    export interface Dependencies {
        readonly nowEpochMs: () => number;
        /** The longest wait for one timer, after which a time that a leap of the clock brought is found. */
        readonly maxWaitMs: number;
        /** Takes each run that started, so that the engine reports its failure and waits for it when it stops. */
        readonly retainRun: (taskId: string, run: Promise<void>) => void;
    }
}

/**
 * The engine's tasks that work in memory and say exactly when. Each starts when its time comes, beside a pass whose
 * other tasks still read storage to answer whether they have work, and never while it runs.
 */
export class InboxOutboxEngineOnTimeTasks {
    private readonly dependencies: InboxOutboxEngineOnTimeTasks.Dependencies;
    private readonly tasks = new Map<string, OnTimeTask>();
    private isStarted = false;
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(dependencies: InboxOutboxEngineOnTimeTasks.Dependencies) {
        this.dependencies = dependencies;
    }

    include(taskId: string, run: () => Promise<void>): void {
        this.tasks.set(taskId, { run, readyAtMs: undefined, isRunning: false });
    }

    exclude(taskId: string): boolean {
        return this.tasks.delete(taskId);
    }

    has(taskId: string): boolean {
        return this.tasks.has(taskId);
    }

    setReadyAt(taskId: string, readyAtMs: number | undefined): void {
        const task = this.tasks.get(taskId);
        if (task !== undefined && task.readyAtMs !== readyAtMs) {
            task.readyAtMs = readyAtMs;
            this.scheduleEarliest();
        }
    }

    start(): void {
        this.isStarted = true;
        this.scheduleEarliest();
    }

    /** Starts no run any more; the times set stay for the next start. */
    stop(): void {
        this.isStarted = false;
        clearTimeout(this.timer);
    }

    private scheduleEarliest(): void {
        clearTimeout(this.timer);
        const readyAtMs = [...this.tasks.values()].map((task) =>
            task.isRunning ? Infinity : task.readyAtMs ?? Infinity
        );
        const earliestMs = Math.min(Infinity, ...readyAtMs);
        if (this.isStarted && earliestMs !== Infinity) {
            const { nowEpochMs, maxWaitMs } = this.dependencies;
            const waitMs = Math.min(maxWaitMs, Math.max(0, earliestMs - nowEpochMs()));
            this.timer = setTimeout(() => this.startReady(), waitMs);
        }
    }

    private startReady(): void {
        const nowMs = this.dependencies.nowEpochMs();
        for (const [taskId, task] of this.tasks) {
            if (!task.isRunning && task.readyAtMs !== undefined && task.readyAtMs <= nowMs) {
                task.readyAtMs = undefined;
                this.dependencies.retainRun(taskId, this.runTask(task));
            }
        }
        this.scheduleEarliest();
    }

    private async runTask(task: OnTimeTask): Promise<void> {
        task.isRunning = true;
        try {
            await task.run();
        }
        finally {
            task.isRunning = false;
            this.scheduleEarliest();
        }
    }
}
