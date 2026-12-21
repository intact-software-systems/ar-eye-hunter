export const REHEARSAL_INTERRUPT_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 } as const;

export type RehearsalInterruptSignal = keyof typeof REHEARSAL_INTERRUPT_EXIT_CODES;

/** What a signal does: the first stops what the run started; a later one kills what is left. Neither exits. */
export interface RehearsalInterruptStep {
    readonly interruptedBy: RehearsalInterruptSignal;
    readonly step: 'stop' | 'kill';
}

/** The run's abort once interrupted: it unwinds through every cleanup, the run database's drop among them. */
export class RehearsalInterrupted extends Error {
    readonly signal: RehearsalInterruptSignal;

    constructor(signal: RehearsalInterruptSignal, what: string) {
        super(`The rehearsal was interrupted by ${signal}; ${what} does not start.`);
        this.name = 'RehearsalInterrupted';
        this.signal = signal;
    }
}

export function computeRehearsalInterruptStep(
    interruptedBy: RehearsalInterruptSignal | null,
    signal: RehearsalInterruptSignal
): RehearsalInterruptStep {
    return interruptedBy === null ? { interruptedBy: signal, step: 'stop' } : { interruptedBy, step: 'kill' };
}

export function toRehearsalInterruptedStart(
    interruptedBy: RehearsalInterruptSignal | null,
    what: string
): RehearsalInterrupted | null {
    return interruptedBy === null ? null : new RehearsalInterrupted(interruptedBy, what);
}
