import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

import { toPublicationWorkloadIssue } from '../to-publication-workload-issue.ts';

/**
 * The clock a point's stamps and ages are read on, stated outright: each agent's own, which only agents of one machine
 * share, or the API's, to which every agent measures its own clock before it signs in.
 */
export type PublicationWorkloadClock = PublicationWorkloadOwnClock | PublicationWorkloadApiTimeClock;

export interface PublicationWorkloadOwnClock {
    readonly kind: 'own';
}

/** An agent that cannot measure its offset fails there and then: it records no age rather than one across two clocks. */
export interface PublicationWorkloadApiTimeClock {
    readonly kind: 'api-time';
}

const PUBLICATION_WORKLOAD_CLOCK_KINDS: readonly string[] = ['own', 'api-time'];

/** What a clock is checked against besides its own kind. */
export interface PublicationWorkloadClockBounds {
    /** Whether subscribers of the point leave and return, of membership or of subscription. */
    readonly churns: boolean;
}

/**
 * A churner's owed frames are split by the publishers' command times against the churner's own, both read as they are
 * on each agent's clock: a point whose agents need the API's clock would split them across two.
 */
export function validatePublicationWorkloadClock(
    clock: PublicationWorkloadClock,
    bounds: PublicationWorkloadClockBounds
): readonly RallarValidationIssue[] {
    if (!PUBLICATION_WORKLOAD_CLOCK_KINDS.includes(clock.kind)) {
        return [toPublicationWorkloadIssue(
            '$.clock',
            'invalid-clock',
            `Expected a clock of kind ${PUBLICATION_WORKLOAD_CLOCK_KINDS.join(' or ')}.`
        )];
    }
    return clock.kind === 'api-time' && bounds.churns
        ? [toPublicationWorkloadIssue(
            '$.clock',
            'api-time-with-churn',
            'Expected no churn in a point on the API\'s clock: the frames a churner is owed are split by command times ' +
                'on each agent\'s own clock.'
        )]
        : [];
}
