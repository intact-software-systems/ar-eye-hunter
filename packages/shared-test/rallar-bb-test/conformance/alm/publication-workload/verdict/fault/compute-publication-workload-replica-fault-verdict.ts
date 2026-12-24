import { Either } from '@shared/resilience/Either.ts';

import {
    computePublicationWorkloadVerdict,
    type PublicationWorkloadUnusableVerdict,
    type PublicationWorkloadVerdict,
    type PublicationWorkloadVerdictInput
} from '../compute-publication-workload-verdict.ts';
import { resolvePublicationWorkloadStartedAgentRuns } from '../decode-publication-workload-agent-runs.ts';
import { toPublicationWorkloadRun } from '../to-publication-workload-run.ts';

import {
    computePublicationWorkloadReplicaFaultReport,
    toPublicationWorkloadReconnectFailures,
    type PublicationWorkloadReplicaFaultReport
} from './compute-publication-workload-replica-fault-report.ts';
import type { PublicationWorkloadRecoveredReplica } from './decode-publication-workload-replica-fault-record.ts';

/**
 * Judges a run during which one API replica was stopped (D1144, ruling 7): a pass needs what
 * `computePublicationWorkloadVerdict` asks of any run, and every session that dropped connected again when it was due.
 * A run that measured no fault is void, and `unusable` even where it failed, since nothing then ties the failure to the
 * fault. The left of `replica` says why no record of the fault can be used.
 */
export function computePublicationWorkloadReplicaFaultVerdict(
    input: PublicationWorkloadVerdictInput,
    replica: Either<readonly string[], PublicationWorkloadRecoveredReplica>
): PublicationWorkloadVerdict {
    const { parameters, rooms, evidence } = input;
    const { eventRows } = evidence;
    const agentRuns = resolvePublicationWorkloadStartedAgentRuns(evidence);
    const run = toPublicationWorkloadRun({ parameters, rooms, agentRuns, eventRows });
    return replica
        .flatMap<readonly string[], PublicationWorkloadReplicaFaultReport>(
            (issues) => Either.ofLeft(issues),
            (recovered) => computePublicationWorkloadReplicaFaultReport(run, eventRows, recovered)
        )
        .fold<PublicationWorkloadVerdict>(
            (reasons) => toPublicationWorkloadVoidVerdict(evidence.distributedRun.state, reasons),
            (report) => toVerdictUnderFault(computePublicationWorkloadVerdict(input), report)
        );
}

export function toPublicationWorkloadVoidVerdict(
    runState: PublicationWorkloadUnusableVerdict['runState'],
    reasons: readonly string[]
): PublicationWorkloadUnusableVerdict {
    return { outcome: 'unusable', runState, issues: reasons.map((reason) => `void, to be run again: ${reason}`) };
}

function toVerdictUnderFault(
    verdict: PublicationWorkloadVerdict,
    replicaFault: PublicationWorkloadReplicaFaultReport
): PublicationWorkloadVerdict {
    if (verdict.outcome === 'unusable') {
        return verdict;
    }
    const failures = [...verdict.failures, ...toPublicationWorkloadReconnectFailures(replicaFault)];
    return verdict.evidence === 'incomplete'
        ? { ...verdict, failures, replicaFault }
        : { ...verdict, outcome: failures.length === 0 ? 'passed' : 'failed', failures, replicaFault };
}
