import type { ControlDistributedRunSnapshot } from '../../../../control-snapshots.ts';

import type { PublicationWorkloadDeliverySoFar } from './compute-publication-workload-delivery-so-far.ts';
import type { PublicationWorkloadReplicaFaultReport } from './fault/compute-publication-workload-replica-fault-report.ts';
import type { PublicationWorkloadRecordings } from './recordings/compute-publication-workload-recordings.ts';

type RunState = ControlDistributedRunSnapshot['state'];

/** A run that ended without a pass or whose stopped replica did not come back, and whose evidence cannot show what it delivered. */
export interface PublicationWorkloadIncompleteVerdict extends PublicationWorkloadDeliverySoFar {
    readonly outcome: 'failed';
    readonly evidence: 'incomplete';
    readonly runState: RunState;
    readonly failures: readonly string[];
    /** Why the evidence cannot be judged, one sentence each. */
    readonly evidenceIssues: readonly string[];
    /** Reported, never judged; `null` where an artifact cannot be read. */
    readonly recordings: PublicationWorkloadRecordings | null;
    /** Absent for a run no replica was stopped in. */
    readonly replicaFault?: PublicationWorkloadReplicaFaultReport;
}

interface PublicationWorkloadIncompleteVerdictInput {
    readonly runState: RunState;
    readonly evidenceIssues: readonly string[];
    readonly soFar: PublicationWorkloadDeliverySoFar;
    readonly recordings: PublicationWorkloadRecordings | null;
}

/** What stands for a comparison where the artifacts could not be read at all. */
export const NO_PUBLICATION_WORKLOAD_DELIVERY_SO_FAR: PublicationWorkloadDeliverySoFar = {
    missingSoFar: [],
    duplicatesSoFar: [],
    notCompared: ['every publisher and subscriber: an artifact cannot be read']
};

/** The run ended, and not with a pass. One that passed, or that has not ended, did not fail. */
export function hasPublicationWorkloadRunFailed(runState: RunState): boolean {
    return runState === 'failed' || runState === 'cancelled' || runState === 'timed-out';
}

/** A run that has not ended has no verdict, however whole its evidence: what it delivers is still to come. */
export function validatePublicationWorkloadRunEnded(runState: RunState): readonly string[] {
    return runState === 'passed' || hasPublicationWorkloadRunFailed(runState)
        ? []
        : [`the distributed run has not ended: it is ${runState}`];
}

export function toPublicationWorkloadRunStateFailures(runState: RunState): readonly string[] {
    return hasPublicationWorkloadRunFailed(runState) ? [`the distributed run ended ${runState}, not passed`] : [];
}

export function toPublicationWorkloadIncompleteVerdict(
    { runState, evidenceIssues, soFar, recordings }: PublicationWorkloadIncompleteVerdictInput
): PublicationWorkloadIncompleteVerdict {
    return {
        outcome: 'failed',
        evidence: 'incomplete',
        runState,
        failures: toPublicationWorkloadRunStateFailures(runState),
        evidenceIssues,
        recordings,
        ...soFar
    };
}
