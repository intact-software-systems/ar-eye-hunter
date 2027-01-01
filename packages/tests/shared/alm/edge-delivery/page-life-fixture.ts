import { AsyncLocalStorage } from 'node:async_hooks';

type PageTimerHandle = Parameters<typeof clearTimeout>[0];

const runningLife = new AsyncLocalStorage<PageLife>();

/** Every timer that a page starts from now on belongs to it. The fake timers, which a test installs before, take them away again. */
export function installPageTimers(): void {
    Object.assign(globalThis, {
        ...toPageTimer('setTimeout', 'clearTimeout'),
        ...toPageTimer('setInterval', 'clearInterval')
    });
}

function toPageTimer(set: 'setTimeout' | 'setInterval', clear: 'clearTimeout' | 'clearInterval') {
    const { [set]: setTimer, [clear]: clearTimer } = globalThis;
    return {
        [set]: (run: () => void, delayMs?: number) => {
            const life = runningLife.getStore();
            const handle: ReturnType<typeof setTimer> = setTimer(() => life === undefined ? run() : life.runTimer(handle, run), delayMs);
            return handle;
        },
        [clear]: (handle: Parameters<typeof clearTimer>[0]) => {
            runningLife.getStore()?.forgetTimer(handle);
            clearTimer(handle);
        }
    };
}

/** Whether one page of a test runs. A frozen one runs no timer until it wakes, and one that is over never again. */
export class PageLife {
    private state: 'runs' | 'frozen' | 'over' = 'runs';
    /** The timers that came due while the page was frozen, in that order. */
    private readonly waiting = new Map<PageTimerHandle, () => void>();

    get isFrozen(): boolean {
        return this.state === 'frozen';
    }

    get isOver(): boolean {
        return this.state === 'over';
    }

    freeze(): void {
        this.state = 'frozen';
    }

    end(): void {
        this.state = 'over';
        this.waiting.clear();
    }

    /** Lets the page run again, and answers what runs the timers that came due meanwhile. */
    wake(): () => void {
        this.state = 'runs';
        return () => {
            for (const [handle, run] of this.waiting) {
                this.waiting.delete(handle);
                this.run(run);
            }
        };
    }

    runTimer(handle: PageTimerHandle, run: () => void): void {
        if (this.state === 'frozen') {
            this.waiting.set(handle, run);
        }
        else if (this.state === 'runs') {
            this.run(run);
        }
    }

    forgetTimer(handle: PageTimerHandle): void {
        this.waiting.delete(handle);
    }

    /** What `run` starts is the page's own, also what it starts later. */
    run<T>(run: () => T): T {
        return runningLife.run(this, run);
    }

    /** `target` with methods that run as the page's own. */
    own<T extends object>(target: T): T {
        return new Proxy(target, {
            get: (_, key) => {
                const value = Reflect.get(target, key, target);
                return typeof value === 'function' ? (...input: readonly object[]) => this.run(() => Reflect.apply(value, target, input)) : value;
            }
        });
    }
}
