import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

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
import type { PublicationWorkloadRecoveredReplica } from './decode-publication-workload-replica-fault-record.ts';

/** A stopped replica and what the stop did to the run's sessions, on the API's clock. */
export interface PublicationWorkloadReplicaFaultReport extends PublicationWorkloadRecoveredReplica {
    readonly reconnectDueAtEpochMs: number;
    readonly droppedSessions: readonly PublicationWorkloadDroppedSession[];
    /** The agents that left no reading of their clock: whether their sessions dropped is not known. */
    readonly unplacedAgentIds: readonly string[];
}

/** The left is every reason the run measured no fault, and so is void. */
export function computePublicationWorkloadReplicaFaultReport(
    { parameters, rooms }: PublicationWorkloadRun,
    eventRows: readonly ApiJsonValue[],
    replica: PublicationWorkloadRecoveredReplica
): Either<readonly string[], PublicationWorkloadReplicaFaultReport> {
    const agents = rooms.flatMap((room) => [...room.publishers, ...room.subscribers, ...room.churners]);
    const placed = agents.flatMap(({ agentId, clock: results }): readonly PublicationWorkloadPlacedAgent[] => {
        const clock = resolveClockReadings(results, parameters.clock);
        return clock === undefined ? [] : [{ agentId, clock }];
    });
    const sentAtEpochMs = rooms.flatMap(({ publishers }) => publishers).flatMap((publisher) => {
        const clock = placed.find(({ agentId }) => agentId === publisher.agentId)?.clock;
        const sends = decodePublicationWorkloadSends(publisher, publisher.agentId).right;
        return clock === undefined || sends === undefined
            ? []
            : sends.map((send) => send.sentAtEpochMs + clock.before.offsetMs);
    });
    const dropped = computePublicationWorkloadDroppedSessions(placed, eventRows, replica);
    const issues = [
        ...validateStopInWindow(replica.stopRequestedAtEpochMs, sentAtEpochMs),
        ...(dropped.left ?? []),
        ...(dropped.right?.length === 0
            ? ['no session is shown to have dropped between the stop and the replica being healthy again']
            : [])
    ];
    return issues.length > 0 || dropped.right === undefined ? Either.ofLeft(issues) : Either.ofRight({
        ...replica,
        reconnectDueAtEpochMs: replica.healthyAtEpochMs + PUBLICATION_WORKLOAD_RECONNECT_BOUND_MS,
        droppedSessions: dropped.right,
        unplacedAgentIds: agents.map(({ agentId }) => agentId)
            .filter((agentId) => !placed.some((agent) => agent.agentId === agentId))
    });
}

/** One sentence for each session that was not connected when it was due back. */
export function toPublicationWorkloadReconnectFailures(
    { droppedSessions, healthyAtEpochMs, reconnectDueAtEpochMs }: PublicationWorkloadReplicaFaultReport
): readonly string[] {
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

function validateStopInWindow(stopRequestedAtEpochMs: number, sentAtEpochMs: readonly number[]): readonly string[] {
    if (sentAtEpochMs.length === 0) {
        return ['no publisher left the times of its frames, so the stop cannot be placed among them'];
    }
    const first = Math.min(...sentAtEpochMs);
    const last = Math.max(...sentAtEpochMs);
    return stopRequestedAtEpochMs >= first && stopRequestedAtEpochMs <= last ? [] : [
        `the replica was asked to stop at ${new Date(stopRequestedAtEpochMs).toISOString()}, and the publishers sent ` +
        `from ${new Date(first).toISOString()} to ${new Date(last).toISOString()}`
    ];
}
