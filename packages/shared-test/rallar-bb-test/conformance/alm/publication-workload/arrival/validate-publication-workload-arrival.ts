import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

import { decodePositiveInteger } from '../../../../runtime/decode-runtime-result-values.ts';
import { toPublicationWorkloadIssue } from '../to-publication-workload-issue.ts';

/** When a room's subscribers connect once its group exists: all at once, each asking for its join once, or in waves. */
export type PublicationWorkloadArrival = PublicationWorkloadArrivalTogether | PublicationWorkloadArrivalWaves;

export interface PublicationWorkloadArrivalTogether {
    readonly kind: 'together';
}

/** The first wave connects at once, each further one `intervalMs` after the one before it. Churners wait for none. */
export interface PublicationWorkloadArrivalWaves {
    readonly kind: 'waves';
    /** The subscribers of each wave; the last holds what is left. */
    readonly size: number;
    readonly intervalMs: number;
    /** How often a subscriber may ask for its room join while the server answers 503. */
    readonly roomJoinAttempts: number;
}

/** One wave: how many subscribers connect together, and how long after the group exists. */
export interface PublicationWorkloadArrivalWave {
    readonly agentCount: number;
    readonly delayMs: number;
}

const PUBLICATION_WORKLOAD_ARRIVAL_KINDS: readonly string[] = ['together', 'waves'];

export function validatePublicationWorkloadArrival(
    arrival: PublicationWorkloadArrival
): readonly RallarValidationIssue[] {
    if (!PUBLICATION_WORKLOAD_ARRIVAL_KINDS.includes(arrival.kind)) {
        return [toPublicationWorkloadIssue('$.arrival.kind', 'invalid-arrival', 'Expected together or waves.')];
    }
    return arrival.kind === 'together'
        ? []
        : (['size', 'intervalMs', 'roomJoinAttempts'] as const)
            .filter((field) => decodePositiveInteger(arrival[field]) === undefined)
            .map((field) =>
                toPublicationWorkloadIssue(
                    `$.arrival.${field}`,
                    'invalid-arrival',
                    'Expected an integer of at least 1.'
                )
            );
}

/** The waves `subscriberCount` subscribers connect in, in order; one for a room whose subscribers connect together. */
export function computePublicationWorkloadArrivalWaves(
    arrival: PublicationWorkloadArrival,
    subscriberCount: number
): readonly PublicationWorkloadArrivalWave[] {
    if (arrival.kind === 'together') {
        return [{ agentCount: subscriberCount, delayMs: 0 }];
    }
    const { size, intervalMs } = arrival;
    return Array.from({ length: Math.ceil(subscriberCount / size) }, (_, index) => ({
        agentCount: Math.min(size, subscriberCount - index * size),
        delayMs: index * intervalMs
    }));
}
