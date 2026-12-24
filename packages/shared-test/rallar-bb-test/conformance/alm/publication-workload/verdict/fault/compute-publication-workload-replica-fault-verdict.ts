import type { Either } from '@shared/resilience/Either.ts';

import {
    computePublicationWorkloadIncompleteEvidenceVerdict,
    computePublicationWorkloadVerdict,
    type PublicationWorkloadUnusableVerdict,
    type PublicationWorkloadVerdict,
    type PublicationWorkloadVerdictInput
} from '../compute-publication-workload-verdict.ts';
import { resolvePublicationWorkloadStartedAgentRuns } from '../decode-publication-workload-agent-runs.ts';
import { toPublicationWorkloadRun } from '../to-publication-workload-run.ts';

import {
    computePublicationWorkloadReplicaFaultReport,
    toPublicationWorkloadReplicaFaultFailures,
    validatePublicationWorkloadStopInWindow,
    type PublicationWorkloadReplicaFaultReport
} from './compute-publication-workload-replica-fault-report.ts';
import type { PublicationWorkloadStoppedReplica } from './decode-publication-workload-replica-fault-record.ts';

/**
 * Judges a run during which one API replica was stopped (D1144, ruling 7): a pass needs what
 * `computePublicationWorkloadVerdict` asks of any run, and every session that dropped connected again when it was due.
 * A replica that did not come back fails the run, whatever else the evidence shows. A run that measured no fault is
 * void, and `unusable` even where it failed, since nothing then ties the failure to the fault. The left of `replica`
 * says why no record of the fault can be used.
 */
export function computePublicationWorkloadReplicaFaultVerdict(
    input: PublicationWorkloadVerdictInput,
    replica: Either<readonly string[], PublicationWorkloadStoppedReplica>
): PublicationWorkloadVerdict {
    const runState = input.evidence.distributedRun.state;
    return replica.fold<PublicationWorkloadVerdict>(
        (reasons) => toPublicationWorkloadVoidVerdict(runState, reasons),
        (stopped) => computeStoppedReplicaVerdict(input, stopped)
    );
}

function computeStoppedReplicaVerdict(
    input: PublicationWorkloadVerdictInput,
    stopped: PublicationWorkloadStoppedReplica
): PublicationWorkloadVerdict {
    const { parameters, rooms, evidence } = input;
    const { eventRows, distributedRun: { state: runState } } = evidence;
    const agentRuns = resolvePublicationWorkloadStartedAgentRuns(evidence);
    const run = toPublicationWorkloadRun({ parameters, rooms, agentRuns, eventRows });
    const outsideWindow = validatePublicationWorkloadStopInWindow(run, stopped);
    if (outsideWindow.length > 0) {
        return toPublicationWorkloadVoidVerdict(runState, outsideWindow);
    }
    const verdict = computePublicationWorkloadVerdict(input);
    return computePublicationWorkloadReplicaFaultReport(run, eventRows, stopped).fold<PublicationWorkloadVerdict>(
        // Evidence that cannot show an exact run, as a log cut at the end of a row, cannot show that no session dropped.
        (reasons) => verdict.outcome === 'unusable' ? verdict : toPublicationWorkloadVoidVerdict(runState, reasons),
        (report) => toVerdictUnderFault(input, verdict, report)
    );
}

export function toPublicationWorkloadVoidVerdict(
    runState: PublicationWorkloadUnusableVerdict['runState'],
    reasons: readonly string[]
): PublicationWorkloadUnusableVerdict {
    return { outcome: 'unusable', runState, issues: reasons.map((reason) => `void, to be run again: ${reason}`) };
}

function toVerdictUnderFault(
    input: PublicationWorkloadVerdictInput,
    judged: PublicationWorkloadVerdict,
    replicaFault: PublicationWorkloadReplicaFaultReport
): PublicationWorkloadVerdict {
    if (judged.outcome === 'unusable' && replicaFault.healthyAtEpochMs !== null) {
        return judged;
    }
    const verdict = judged.outcome === 'unusable'
        ? computePublicationWorkloadIncompleteEvidenceVerdict(input, judged.issues)
        : judged;
    const failures = [...verdict.failures, ...toPublicationWorkloadReplicaFaultFailures(replicaFault)];
    return verdict.evidence === 'incomplete'
        ? { ...verdict, failures, replicaFault }
        : { ...verdict, outcome: failures.length === 0 ? 'passed' : 'failed', failures, replicaFault };
}
