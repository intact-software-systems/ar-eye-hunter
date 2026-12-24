import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { decodeRallarBlackBoxClockReading } from '../../../../../clock/decode-rallar-black-box-clock-reading.ts';
import {
    decodePublicationWorkloadClockReadings,
    type PublicationWorkloadClockReadings,
    type PublicationWorkloadClockResults
} from '../../clock/decode-publication-workload-clock-readings.ts';
import type { PublicationWorkloadClock } from '../../clock/validate-publication-workload-clock.ts';
import { decodePublicationWorkloadSends } from '../../decode-publication-workload-publisher-figures.ts';
import type { PublicationWorkloadRun } from '../../to-publication-workload-figures.ts';

import {
    computePublicationWorkloadDroppedSessions,
    PUBLICATION_WORKLOAD_RECONNECT_BOUND_MS,
    type PublicationWorkloadDroppedSession,
    type PublicationWorkloadPlacedAgent
} from './compute-publication-workload-dropped-sessions.ts';
import type { PublicationWorkloadStoppedReplica } from './decode-publication-workload-replica-fault-record.ts';

/** A stopped replica and what the stop did to the run's sessions, on the API's clock. */
export interface PublicationWorkloadReplicaFaultReport extends PublicationWorkloadStoppedReplica {
    /** `null` where the replica did not come back: then no time is set by which a session is due. */
    readonly reconnectDueAtEpochMs: number | null;
    readonly droppedSessions: readonly PublicationWorkloadDroppedSession[];
    /**
     * The agents that left no reading of their clock, or a row of their socket that cannot be read: whether their
     * sessions dropped is not known.
     */
    readonly unplacedAgentIds: readonly string[];
}

export function computePublicationWorkloadReplicaFaultReport(
    run: PublicationWorkloadRun,
    eventRows: readonly ApiJsonValue[],
    replica: PublicationWorkloadStoppedReplica
): PublicationWorkloadReplicaFaultReport {
    const placed = toPlacedAgents(run);
    const { droppedSessions, unreadAgentIds } = computePublicationWorkloadDroppedSessions(placed, eventRows, replica);
    return {
        ...replica,
        reconnectDueAtEpochMs: replica.healthyAtEpochMs === null
            ? null
            : replica.healthyAtEpochMs + PUBLICATION_WORKLOAD_RECONNECT_BOUND_MS,
        droppedSessions,
        unplacedAgentIds: toAgents(run).map(({ agentId }) => agentId).filter((agentId) =>
            !placed.some((agent) => agent.agentId === agentId) || unreadAgentIds.includes(agentId)
        )
    };
}

/** What evidence that is not whole leaves unknown of the fault, one sentence each, and what to do. */
export function validatePublicationWorkloadFaultEvidence(
    run: PublicationWorkloadRun,
    { droppedSessions, unplacedAgentIds }: PublicationWorkloadReplicaFaultReport
): readonly string[] {
    const gaps = [
        ...(computeSentAtEpochMs(run).length === 0
            ? ['no publisher left the times of its frames, so whether the stop was inside the window is not known']
            : []),
        ...toPublicationWorkloadUnplacedIssues(unplacedAgentIds),
        ...(droppedSessions.length === 0
            ? ['no session is shown to have been dropped by the stop, and this evidence cannot show that none was']
            : [])
    ];
    return gaps.length === 0 ? [] : [
        ...gaps,
        'compare results.jsonl and events.jsonl with those on the API host: if these were cut, fetch them again and ' +
        'judge again'
    ];
}

export function toPublicationWorkloadUnplacedIssues(unplacedAgentIds: readonly string[]): readonly string[] {
    return unplacedAgentIds.length === 0 ? [] : [
        `whether a session dropped is not known of ${unplacedAgentIds.join(', ')}, since their clock against the ` +
        'API\'s, or a row of their socket, cannot be read'
    ];
}

/** A stop before the first frame or after the last measured nothing, whatever became of the replica. */
export function validatePublicationWorkloadStopInWindow(
    run: PublicationWorkloadRun,
    { stopRequestedAtEpochMs }: PublicationWorkloadStoppedReplica
): readonly string[] {
    const sentAtEpochMs = computeSentAtEpochMs(run);
    const first = Math.min(...sentAtEpochMs);
    const last = Math.max(...sentAtEpochMs);
    return sentAtEpochMs.length === 0 || (stopRequestedAtEpochMs >= first && stopRequestedAtEpochMs <= last) ? [] : [
        `the replica was asked to stop at ${new Date(stopRequestedAtEpochMs).toISOString()}, and the publishers sent ` +
        `from ${new Date(first).toISOString()} to ${new Date(last).toISOString()}`
    ];
}

/** One sentence for a replica that did not come back, or for each session that was not connected when it was due back. */
export function toPublicationWorkloadReplicaFaultFailures(
    report: PublicationWorkloadReplicaFaultReport
): readonly string[] {
    const { unit, startedAtEpochMs, droppedSessions, healthyAtEpochMs, reconnectDueAtEpochMs } = report;
    if (healthyAtEpochMs === null || reconnectDueAtEpochMs === null) {
        return [
            `${unit} did not come back: it was started at ${new Date(startedAtEpochMs).toISOString()} and did not ` +
            'answer within the fault\'s health wait'
        ];
    }
    return droppedSessions.flatMap(({ agentId, connectedAgainAtEpochMs }) => {
        if (connectedAgainAtEpochMs === null) {
            return [`the dropped session of ${agentId} was not connected again to the end of its page's log`];
        }
        return connectedAgainAtEpochMs <= reconnectDueAtEpochMs ? [] : [
            `the dropped session of ${agentId} was connected again ${connectedAgainAtEpochMs - healthyAtEpochMs} ms ` +
            `after the replica was healthy, and ${PUBLICATION_WORKLOAD_RECONNECT_BOUND_MS} ms are allowed`
        ];
    });
}

function toAgents({ rooms }: PublicationWorkloadRun) {
    return rooms.flatMap((room) => [...room.publishers, ...room.subscribers, ...room.churners]);
}

function toPlacedAgents(run: PublicationWorkloadRun): readonly PublicationWorkloadPlacedAgent[] {
    return toAgents(run).flatMap(({ agentId, clock: results }) => {
        const clock = resolveClockReadings(results, run.parameters.clock);
        return clock === undefined ? [] : [{ agentId, clock }];
    });
}

/** When the publishers sent their frames, on the API's clock; none of a publisher that left no times. */
function computeSentAtEpochMs(run: PublicationWorkloadRun): readonly number[] {
    const placed = toPlacedAgents(run);
    return run.rooms.flatMap(({ publishers }) => publishers).flatMap((publisher) => {
        const clock = placed.find(({ agentId }) => agentId === publisher.agentId)?.clock;
        const sends = decodePublicationWorkloadSends(publisher, publisher.agentId).right;
        return clock === undefined || sends === undefined
            ? []
            : sends.map((send) => send.sentAtEpochMs + clock.before.offsetMs);
    });
}

/** An agent whose recipe stopped at a failed command never took its second reading, and is placed by its first. */
function resolveClockReadings(
    results: PublicationWorkloadClockResults,
    clock: PublicationWorkloadClock
): PublicationWorkloadClockReadings | undefined {
    const before = decodeRallarBlackBoxClockReading(results.before);
    return before === undefined
        ? undefined
        : decodePublicationWorkloadClockReadings(results, '$', clock).right ?? { before, after: null };
}
