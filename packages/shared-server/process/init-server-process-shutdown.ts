import { stopServerProcess, type StopServerProcessInput } from './stop-server-process.ts';

export type ServerProcessSignal = 'SIGTERM' | 'SIGINT';

/** Ctrl+C under npm or concurrently reaches the server twice within milliseconds: once from the tty, once forwarded. */
const REPEATED_SIGNAL_WINDOW_MS = 1_000;

/** The slice of `process` a server's signal shutdown needs. */
export interface ServerProcessSignals {
    on(signal: ServerProcessSignal, listener: () => void): void;
    exit(code: number): void;
}

export interface ServerProcessShutdownInput extends StopServerProcessInput {
    readonly process: ServerProcessSignals;
    readonly signals: readonly ServerProcessSignal[];
    readonly log: Pick<Console, 'error' | 'log'>;
}

/**
 * A signal listener replaces the runtime's default terminate action, so the listener owns the exit: the first
 * signal runs the graceful stop and exits 0 (1 when a step failed). A signal repeated within a second is the same
 * request; a later one exits 1 at once. A stop still running at the deadline also exits 1.
 */
export function initServerProcessShutdown(input: ServerProcessShutdownInput): void {
    let stoppingSinceMs: number | undefined;
    const stopOnSignal = (signal: ServerProcessSignal): void => {
        if (stoppingSinceMs !== undefined) {
            if (input.timers.nowMs() - stoppingSinceMs < REPEATED_SIGNAL_WINDOW_MS) {
                return;
            }
            input.log.error(`Received ${signal} while stopping; exiting without waiting for the stop.`);
            input.process.exit(1);
            return;
        }
        stoppingSinceMs = input.timers.nowMs();
        input.log.log(`Received ${signal}; stopping the server.`);
        stopServerProcess(input);
    };
    for (const signal of input.signals) {
        input.process.on(signal, () => stopOnSignal(signal));
    }
}
