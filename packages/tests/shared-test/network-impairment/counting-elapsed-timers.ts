import { createDefaultElapsedTimers, type Timers } from '@shared/resilience/timers.ts';

/** The machine's elapsed clock and real timers, which also say how many timers are armed. */
export interface CountingElapsedTimers extends Timers {
    /** The timers scheduled that have neither run nor been cancelled, each of which would keep a process alive. */
    getArmedTimerCount(): number;
}

export function createCountingElapsedTimers(): CountingElapsedTimers {
    const timers = createDefaultElapsedTimers();
    let armedTimerCount = 0;
    return {
        nowMs: timers.nowMs,
        schedule: (run, delayMs) => {
            let armed = true;
            const disarm = (): void => {
                armedTimerCount -= armed ? 1 : 0;
                armed = false;
            };
            armedTimerCount += 1;
            const cancel = timers.schedule(() => {
                disarm();
                return run();
            }, delayMs);
            return () => {
                disarm();
                cancel();
            };
        },
        getArmedTimerCount: () => armedTimerCount
    };
}
