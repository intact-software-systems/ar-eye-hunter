import type { AlmSeverePhaseTraffic } from './alm-severe-phase-traffic.ts';
import type { AlmSevereServerResendReading } from './alm-severe-run-evidence.ts';

/**
 * What the server published again by itself while the phase lasted, whichever phase the message was offered in. Both are
 * `not-measured` where the server gave no count at one end of the phase.
 */
export interface AlmSevereServerResendMeasure {
    readonly phase: Exclude<AlmSeverePhaseTraffic['phase'], 'set-up'>;
    /** Messages published again; one message can be, up to three times. */
    readonly republications: number | 'not-measured';
    /**
     * One for each recipient of each of them who had not confirmed the message. A recipient whose receipt was only slow
     * has the message already, and one the first copy never reached gets it from this one, so not each is a second copy.
     */
    readonly copiesPublishedAgain: number | 'not-measured';
}

/** The server counts since it started, so a phase is the difference of the readings at its two ends. */
export function computeAlmSevereServerResends(
    readings: readonly AlmSevereServerResendReading[]
): readonly AlmSevereServerResendMeasure[] {
    const countsAtEndOf = (phase: AlmSeverePhaseTraffic['phase']) => {
        const answer = readings.find((reading) => reading.phase === phase)?.answer;
        return answer?.kind === 'read' ? answer.counts : undefined;
    };
    const spans = [['set-up', 'settled'], ['settled', 'bad'], ['bad', 'recovery'], ['recovery', 'tail']] as const;
    return spans.map(([previous, phase]) => {
        const before = countsAtEndOf(previous);
        const after = countsAtEndOf(phase);
        return before === undefined || after === undefined
            ? { phase, republications: 'not-measured', copiesPublishedAgain: 'not-measured' }
            : {
                phase,
                republications: after.republished - before.republished,
                copiesPublishedAgain: after.recipientsResent - before.recipientsResent
            };
    });
}
