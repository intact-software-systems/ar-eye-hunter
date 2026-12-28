import type { VirtualClock } from './virtual-clock.ts';

export interface SimulatedProcessorTask {
    /** When it was due, and when the page came to it, by the room's clock. */
    readonly dueAtMs: number;
    readonly startedAtMs: number;
    /** What it took this machine, and since when by the machine's own clock. */
    readonly tookMs: number;
    readonly machineStartedAtMs: number;
}

interface WaitingTask {
    readonly dueAtMs: number;
    readonly run: () => void;
}

/**
 * The one main thread of a page. Each of its tasks takes as much of the room's time as it took this machine, with the
 * promises it left, and those due meanwhile wait in their order. So a page that has more to do than time falls behind,
 * as in a browser.
 */
export class SimulatedProcessor {
    readonly tasks: SimulatedProcessorTask[] = [];
    private readonly clock: VirtualClock;
    private readonly readMachineMs: () => number;
    private readonly waiting: WaitingTask[] = [];
    private next = 0;
    private isBusy = false;

    constructor(clock: VirtualClock, readMachineMs: () => number) {
        this.clock = clock;
        this.readMachineMs = readMachineMs;
    }

    getWaitingCount(): number {
        return this.waiting.length - this.next;
    }

    /** Called within a task of the clock: runs `run` in it, or later in one of its own when the thread is busy. */
    run(run: () => void): void {
        this.waiting.push({ dueAtMs: this.clock.nowMs(), run });
        if (!this.isBusy) {
            this.runNext();
        }
    }

    private runNext(): void {
        const { dueAtMs, run } = this.waiting[this.next]!;
        this.next += 1;
        if (this.next === this.waiting.length) {
            this.waiting.length = 0;
            this.next = 0;
        }
        this.isBusy = true;
        const startedAtMs = this.clock.nowMs();
        const machineStartedAtMs = this.readMachineMs();
        this.clock.whenTaskSettled(() => {
            const tookMs = this.readMachineMs() - machineStartedAtMs;
            this.tasks.push({ dueAtMs, startedAtMs, tookMs, machineStartedAtMs });
            this.clock.schedule(tookMs, () => {
                this.isBusy = false;
                if (this.getWaitingCount() > 0) {
                    this.runNext();
                }
            });
        });
        run();
    }
}
