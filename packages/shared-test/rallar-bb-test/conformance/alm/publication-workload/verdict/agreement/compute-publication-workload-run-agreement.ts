import type { Either } from '@shared/resilience/Either.ts';

import type { PublicationWorkloadDeliveryFigures } from './compute-publication-workload-delivery-figures.ts';

/** Fixed before any hosted pair existed (D1397). A difference at a limit still agrees; relayed bytes at theirs are few. */
export const PUBLICATION_WORKLOAD_AGREEMENT_LIMITS = {
    medianMs: 100,
    percentile95Ms: 150,
    relayedBytes: 100_000
} as const;

export interface PublicationWorkloadComparedRun {
    readonly distributedRunId: string;
    readonly pointName: string;
    /** Each build an API replica of the run stated once; none where the artifacts do not state it of every replica. */
    readonly apiBuilds: readonly string[];
    /** The left says why the run cannot be compared. */
    readonly figures: Either<readonly string[], PublicationWorkloadDeliveryFigures>;
}

export interface PublicationWorkloadRunPair {
    readonly first: PublicationWorkloadComparedRun;
    readonly second: PublicationWorkloadComparedRun;
}

export type PublicationWorkloadRunAgreement =
    | PublicationWorkloadComparedAgreement
    | PublicationWorkloadRefusedAgreement;

export interface PublicationWorkloadComparedAgreement {
    /** `different-routes`: a relay carried part of either run, so their ages say nothing of each other. It is no failure. */
    readonly outcome: 'agree' | 'outside' | 'different-routes';
    readonly medianDifferenceMs: number;
    readonly percentile95DifferenceMs: number;
}

export interface PublicationWorkloadRefusedAgreement {
    readonly outcome: 'not-comparable';
    readonly reasons: readonly string[];
}

/** Whether two runs of one point, of the same build, measured the same delivery ages. */
export function computePublicationWorkloadRunAgreement(
    pair: PublicationWorkloadRunPair
): PublicationWorkloadRunAgreement {
    const first = pair.first.figures.right;
    const second = pair.second.figures.right;
    const reasons = validatePublicationWorkloadRunPair(pair);
    if (reasons.length > 0 || first === undefined || second === undefined) {
        return { outcome: 'not-comparable', reasons };
    }
    const medianDifferenceMs = Math.abs(first.medianMs - second.medianMs);
    const percentile95DifferenceMs = Math.abs(first.percentile95Ms - second.percentile95Ms);
    const isWithinLimits = medianDifferenceMs <= PUBLICATION_WORKLOAD_AGREEMENT_LIMITS.medianMs &&
        percentile95DifferenceMs <= PUBLICATION_WORKLOAD_AGREEMENT_LIMITS.percentile95Ms;
    return {
        outcome: isRelayed(first) || isRelayed(second) ? 'different-routes' : isWithinLimits ? 'agree' : 'outside',
        medianDifferenceMs,
        percentile95DifferenceMs
    };
}

/** A build that either run does not state is no reason: the pair is compared, and its build is unknown. */
function validatePublicationWorkloadRunPair({ first, second }: PublicationWorkloadRunPair): readonly string[] {
    const builds = [...new Set([...first.apiBuilds, ...second.apiBuilds])].toSorted();
    return [
        ...(first.distributedRunId === second.distributedRunId
            ? [`both are the run ${first.distributedRunId}`]
            : []),
        ...(first.pointName === second.pointName
            ? []
            : [`the runs are of two points: ${first.pointName} and ${second.pointName}`]),
        ...(builds.length > 1
            ? [`the API replicas of the runs state several builds: ${builds.join(', ')}`]
            : []),
        ...(first.figures.left ?? []).map((issue) => `the first run: ${issue}`),
        ...(second.figures.left ?? []).map((issue) => `the second run: ${issue}`)
    ];
}

function isRelayed({ relayedPairs, relayedBytes }: PublicationWorkloadDeliveryFigures): boolean {
    return relayedPairs > 0 || relayedBytes > PUBLICATION_WORKLOAD_AGREEMENT_LIMITS.relayedBytes;
}
