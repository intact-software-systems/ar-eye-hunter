import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import type { ControlDistributedRunSnapshot } from '../../../../control-snapshots.ts';
import type { PublicationWorkloadRoomRecipes } from '../create-publication-workload-recipes.ts';
import {
    toPublicationWorkloadFigures,
    type PublicationWorkloadFigures,
    type PublicationWorkloadRoomFigures,
    type PublicationWorkloadRoomResults
} from '../to-publication-workload-figures.ts';
import type { PublicationWorkloadParameters } from '../validate-publication-workload-parameters.ts';

import {
    computePublicationWorkloadAgentClocks,
    computePublicationWorkloadAgeUses,
    type PublicationWorkloadAgentClock,
    type PublicationWorkloadAgeUse
} from './compute-publication-workload-clock-report.ts';
import { computePublicationWorkloadDeliverySoFar } from './compute-publication-workload-delivery-so-far.ts';
import {
    hasPublicationWorkloadRunFailed,
    toPublicationWorkloadIncompleteVerdict,
    toPublicationWorkloadRunStateFailures,
    validatePublicationWorkloadRunEnded,
    type PublicationWorkloadIncompleteVerdict
} from './compute-publication-workload-incomplete-verdict.ts';
import { validatePublicationWorkloadArrivals } from './compute-publication-workload-publisher-deliveries.ts';
import {
    computePublicationWorkloadRoomVerdict,
    type PublicationWorkloadDeliveryVerdict,
    type PublicationWorkloadRoomVerdict
} from './compute-publication-workload-room-verdict.ts';
import {
    decodePublicationWorkloadAgentRuns,
    resolvePublicationWorkloadStartedAgentRuns,
    type PublicationWorkloadEvidence
} from './decode-publication-workload-agent-runs.ts';
import type { PublicationWorkloadReplicaFaultReport } from './fault/compute-publication-workload-replica-fault-report.ts';
import {
    computePublicationWorkloadRecordings,
    type PublicationWorkloadRecordings
} from './recordings/compute-publication-workload-recordings.ts';
import { resolvePublicationWorkloadDistinctEventRows } from './resolve-publication-workload-distinct-event-rows.ts';
import { toPublicationWorkloadRun } from './to-publication-workload-run.ts';
import { validatePublicationWorkloadEventCapture } from './validate-publication-workload-event-capture.ts';

export interface PublicationWorkloadVerdictInput {
    readonly parameters: PublicationWorkloadParameters;
    /** The rooms of the point's recipes, in the point's order. */
    readonly rooms: readonly PublicationWorkloadRoomRecipes[];
    readonly evidence: PublicationWorkloadEvidence;
}

export type PublicationWorkloadVerdict =
    | PublicationWorkloadJudgedVerdict
    | PublicationWorkloadIncompleteVerdict
    | PublicationWorkloadUnusableVerdict;

/**
 * Neither a pass nor a failure: the evidence cannot show an exact run, or not the replica fault the run was planned with.
 * The distributed run itself may have failed.
 */
export interface PublicationWorkloadUnusableVerdict {
    readonly outcome: 'unusable';
    /** `null` where the evidence holds no distributed run to read it from. */
    readonly runState: ControlDistributedRunSnapshot['state'] | null;
    readonly issues: readonly string[];
}

export interface PublicationWorkloadJudgedVerdict {
    readonly outcome: 'passed' | 'failed';
    readonly evidence: 'whole';
    readonly runState: ControlDistributedRunSnapshot['state'];
    /** Why the run failed, one sentence each, after its room's id in a run of several rooms; none for a pass. */
    readonly failures: readonly string[];
    readonly rooms: readonly PublicationWorkloadRoomVerdict[];
    /** Reported, never judged. */
    readonly clocks: readonly PublicationWorkloadAgentClock[];
    /** Reported, never judged. */
    readonly ages: readonly PublicationWorkloadAgeUse[];
    /** Reported, never judged. */
    readonly recordings: PublicationWorkloadRecordings;
    readonly figures: PublicationWorkloadFigures;
    /** Absent for a run no replica was stopped in. */
    readonly replicaFault?: PublicationWorkloadReplicaFaultReport;
}

/**
 * A run passes only if every frame its publishers' stages admitted reached every stable subscriber exactly once, or is
 * proven overtaken there: refused or dropped for a newer one, which latest-wins is declared to do. Overtaken frames are counted on
 * their own, never as arrived; any other missing frame is a loss, whatever its cause. Over `ws` under a seeded loss a
 * subscriber is owed what was admitted less what the fault dropped, the family's own rule; over the RTC carriers a
 * dropped send is sent again, so every admitted frame is owed. A churner is owed only the frames of its stays, which
 * its figures split, so it is not judged here. A publisher that owed its subscribers no frame fails the run.
 */
export function computePublicationWorkloadVerdict(input: PublicationWorkloadVerdictInput): PublicationWorkloadVerdict {
    const runState = input.evidence.distributedRun.state;
    const { eventRows, issues: versionIssues } = resolvePublicationWorkloadDistinctEventRows(input.evidence.eventRows);
    const whole = versionIssues.length > 0
        ? Either.ofLeft<readonly string[], PublicationWorkloadJudgedVerdict>(versionIssues)
        : computeWholeVerdict({ ...input, evidence: { ...input.evidence, eventRows } });
    const issues = [...validatePublicationWorkloadRunEnded(runState), ...(whole.left ?? [])];
    if (whole.right !== undefined && issues.length === 0) {
        return whole.right;
    }
    return hasPublicationWorkloadRunFailed(runState)
        ? computePublicationWorkloadIncompleteEvidenceVerdict(input, issues)
        : { outcome: 'unusable', runState, issues };
}

/** A failure on evidence that cannot show an exact run, for the reasons in `issues`, with what it does show. */
export function computePublicationWorkloadIncompleteEvidenceVerdict(
    { parameters, rooms, evidence }: PublicationWorkloadVerdictInput,
    issues: readonly string[]
): PublicationWorkloadIncompleteVerdict {
    const { eventRows: distinctEventRows } = resolvePublicationWorkloadDistinctEventRows(evidence.eventRows);
    const agentRuns = resolvePublicationWorkloadStartedAgentRuns(evidence);
    const recorded = toPublicationWorkloadRun({ parameters, rooms, agentRuns, eventRows: evidence.eventRows });
    const distinct = toPublicationWorkloadRun({ parameters, rooms, agentRuns, eventRows: distinctEventRows });
    return toPublicationWorkloadIncompleteVerdict({
        runState: evidence.distributedRun.state,
        evidenceIssues: [...new Set([...issues, ...validatePublicationWorkloadArrivals(distinct.rooms)])],
        soFar: computePublicationWorkloadDeliverySoFar({ recorded, distinct, rooms, agentRuns }),
        recordings: computePublicationWorkloadRecordings(agentRuns, distinctEventRows)
    });
}

/** The left is every reason the evidence cannot show an exact run. */
function computeWholeVerdict(
    { parameters, rooms, evidence }: PublicationWorkloadVerdictInput
): Either<readonly string[], PublicationWorkloadJudgedVerdict> {
    return decodePublicationWorkloadAgentRuns(evidence).flatMap<readonly string[], PublicationWorkloadJudgedVerdict>(
        (issues) => Either.ofLeft(issues),
        (agentRuns) => {
            const { eventRows, distributedRun } = evidence;
            const captureIssues = validatePublicationWorkloadEventCapture(rooms, agentRuns, eventRows);
            const run = toPublicationWorkloadRun({ parameters, rooms, agentRuns, eventRows });
            const figures = toPublicationWorkloadFigures(run);
            if (captureIssues.length > 0 || figures.right === undefined) {
                return Either.ofLeft([...captureIssues, ...(figures.left ?? [])]);
            }
            return computeJudgedVerdict({
                runState: distributedRun.state,
                eventRows,
                results: run.rooms,
                recordings: computePublicationWorkloadRecordings(agentRuns, eventRows),
                figures: figures.right
            });
        }
    );
}

interface JudgedRun {
    readonly runState: ControlDistributedRunSnapshot['state'];
    readonly eventRows: readonly ApiJsonValue[];
    /** The results each room of `figures` was read from, in the same order. */
    readonly results: readonly PublicationWorkloadRoomResults[];
    readonly recordings: PublicationWorkloadRecordings;
    readonly figures: PublicationWorkloadFigures;
}

function computeJudgedVerdict(run: JudgedRun): Either<readonly string[], PublicationWorkloadJudgedVerdict> {
    const { figures, runState } = run;
    const rooms = figures.measured.rooms.map((room, index) =>
        computePublicationWorkloadRoomVerdict(room, run.results[index], {
            parameters: figures.configured.parameters,
            eventRows: run.eventRows
        })
    );
    const issues = EitherCollectors.toListFoldLefts(rooms).flat();
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    const judgedRooms = EitherCollectors.toListFoldRights(rooms);
    const failures = [
        ...toPublicationWorkloadRunStateFailures(runState),
        ...figures.measured.rooms.flatMap((room, index) => {
            const roomFailures = computeRoomFailures(room, judgedRooms[index]);
            return judgedRooms.length === 1
                ? roomFailures
                : roomFailures.map((failure) => `${judgedRooms[index].group.groupId}: ${failure}`);
        })
    ];
    return Either.ofRight({
        outcome: failures.length === 0 ? 'passed' : 'failed',
        evidence: 'whole',
        runState,
        failures,
        rooms: judgedRooms,
        clocks: figures.measured.rooms.flatMap(computePublicationWorkloadAgentClocks),
        ages: figures.measured.rooms.flatMap(computePublicationWorkloadAgeUses),
        recordings: run.recordings,
        figures
    });
}

function computeRoomFailures(
    figures: PublicationWorkloadRoomFigures,
    verdict: PublicationWorkloadRoomVerdict
): readonly string[] {
    return [
        ...computeLossFailures(figures),
        ...computeAdmissionFailures(verdict),
        ...verdict.deliveries.flatMap(toDeliveryFailure),
        ...figures.subscribers.flatMap(toDuplicateFailure)
    ];
}

/** A seeded loss that dropped nothing measured no loss. A point with none has no count. */
function computeLossFailures(room: PublicationWorkloadRoomFigures): readonly string[] {
    return room.publishers.flatMap(({ agentId, droppedSends }) =>
        droppedSends === 0 ? [`the seeded loss of ${agentId} dropped no send`] : []
    );
}

/** A publisher none of whose frames was owed, for want of an admitted one or of one not dropped, would pass unmeasured. */
function computeAdmissionFailures({ deliveries }: PublicationWorkloadRoomVerdict): readonly string[] {
    const unowed = deliveries.filter(({ admittedFrames, droppedFrames }) => admittedFrames === droppedFrames);
    return [...new Set(unowed.map(({ publisherAgentId }) => publisherAgentId))].map((agentId) =>
        `the subscribers were owed no frame of ${agentId}, so the run measured nothing of it`
    );
}

function toDeliveryFailure(delivery: PublicationWorkloadDeliveryVerdict): readonly string[] {
    const { publisherAgentId, subscriberAgentId, lostFrames, admittedFrames, droppedFrames, lost } = delivery;
    if (lostFrames === 0) {
        return [];
    }
    const named = lost.length === 0 ? '' : `: ${lost.map(({ seq }) => seq).join(', ')}`;
    const unnamed = delivery.unnamedLostFrames === 0
        ? ''
        : `; ${delivery.unnamedLostFrames} not named, among ${delivery.unnamedLostAmong.join(', ')}`;
    return [
        `${subscriberAgentId} lost ${lostFrames} of the ${admittedFrames - droppedFrames} frames of ` +
        `${publisherAgentId} it was owed${named}${unnamed}`
    ];
}

function toDuplicateFailure(
    { agentId, duplicateArrivals }: PublicationWorkloadRoomFigures['subscribers'][number]
): readonly string[] {
    return duplicateArrivals === 0
        ? []
        : [`the page of ${agentId} logged ${duplicateArrivals} copies beyond the first of a frame`];
}
