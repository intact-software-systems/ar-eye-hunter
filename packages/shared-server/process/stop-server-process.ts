import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

export interface StopServerProcessInput {
    /** The slice of `process` that ends it. */
    readonly process: { exit(code: number): void; };
    /** The server's ordered stop; it rejects when any step failed. */
    readonly stop: () => Promise<void>;
    readonly log: Pick<Console, 'error'>;
    /** Background timers: the pending deadline must not hold the process open. */
    readonly timers: Timers;
    /** The bound on the whole ordered stop; past it the process exits 1 without waiting further. */
    readonly deadlineMs: number;
}

/** Runs the ordered stop and ends the process: 0 when it finished, 1 when a step failed or the deadline passed. */
export function stopServerProcess(input: StopServerProcessInput): void {
    input.timers.schedule(() => {
        input.log.error(`The server did not stop within ${input.deadlineMs} ms; exiting.`);
        input.process.exit(1);
    }, input.deadlineMs);
    // Starting the stop inside a promise turns a step that throws before returning into a failed stop.
    Promise.resolve().then(input.stop).then(
        () => input.process.exit(0),
        (error) => {
            input.log.error('Server stop failed:', toError(error));
            input.process.exit(1);
        }
    );
}
