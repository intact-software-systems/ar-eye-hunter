import type { Either } from '@shared/resilience/Either.ts';

import {
    computePublicationWorkloadIncompleteEvidenceVerdict,
    computePublicationWorkloadVerdict,
    type PublicationWorkloadJudgedVerdict,
    type PublicationWorkloadUnusableVerdict,
    type PublicationWorkloadVerdict,
    type PublicationWorkloadVerdictInput
} from '../compute-publication-workload-verdict.ts';
import { resolvePublicationWorkloadStartedAgentRuns } from '../decode-publication-workload-agent-runs.ts';
import { toPublicationWorkloadRun } from '../to-publication-workload-run.ts';

import {
    computePublicationWorkloadReplicaFaultReport,
    toPublicationWorkloadReplicaFaultFailures,
    toPublicationWorkloadUnplacedIssues,
    validatePublicationWorkloadFaultEvidence,
    validatePublicationWorkloadStopInWindow,
    type PublicationWorkloadReplicaFaultReport
} from './compute-publication-workload-replica-fault-report.ts';
import type { PublicationWorkloadStoppedReplica } from './decode-publication-workload-replica-fault-record.ts';

/**
 * Judges a run during which one API replica was stopped (D1144, ruling 7): a pass needs what
 * `computePublicationWorkloadVerdict` asks of any run, and every session that dropped connected again when it was due.
 * A replica that did not come back fails the run, whatever else the evidence shows. A run that measured no fault is
 * void, and `unusable` even where it failed, since nothing then ties the failure to the fault. That no session dropped
 * is shown only by whole evidence. The left of `replica` says why no record of the fault can be used.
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
    const report = computePublicationWorkloadReplicaFaultReport(run, eventRows, stopped);
    const judged = computePublicationWorkloadVerdict(input);
    if (judged.outcome !== 'unusable' && judged.evidence === 'whole') {
        return toVerdictOnWholeEvidence(judged, report);
    }
    const gaps = validatePublicationWorkloadFaultEvidence(run, report);
    if (judged.outcome === 'unusable' && report.healthyAtEpochMs !== null) {
        return { ...judged, issues: [...judged.issues, ...gaps] };
    }
    const incomplete = judged.outcome === 'unusable'
        ? computePublicationWorkloadIncompleteEvidenceVerdict(input, judged.issues)
        : judged;
    return {
        ...incomplete,
        failures: [...incomplete.failures, ...toPublicationWorkloadReplicaFaultFailures(report)],
        evidenceIssues: [...incomplete.evidenceIssues, ...gaps],
        replicaFault: report
    };
}

function toVerdictOnWholeEvidence(
    judged: PublicationWorkloadJudgedVerdict,
    replicaFault: PublicationWorkloadReplicaFaultReport
): PublicationWorkloadVerdict {
    const { healthyAtEpochMs, droppedSessions, unplacedAgentIds } = replicaFault;
    if (healthyAtEpochMs !== null && droppedSessions.length === 0 && unplacedAgentIds.length === 0) {
        return toPublicationWorkloadVoidVerdict(judged.runState, [
            'no session is shown to have dropped between the stop and the replica being healthy again'
        ]);
    }
    const failures = [...judged.failures, ...toPublicationWorkloadReplicaFaultFailures(replicaFault)];
    if (failures.length === 0 && unplacedAgentIds.length > 0) {
        return {
            outcome: 'unusable',
            runState: judged.runState,
            issues: [
                ...toPublicationWorkloadUnplacedIssues(unplacedAgentIds),
                'events.jsonl is whole, so fetching it again does not help: run again'
            ]
        };
    }
    return { ...judged, outcome: failures.length === 0 ? 'passed' : 'failed', failures, replicaFault };
}

export function toPublicationWorkloadVoidVerdict(
    runState: PublicationWorkloadUnusableVerdict['runState'],
    reasons: readonly string[]
): PublicationWorkloadUnusableVerdict {
    return { outcome: 'unusable', runState, issues: reasons.map((reason) => `void, to be run again: ${reason}`) };
}
