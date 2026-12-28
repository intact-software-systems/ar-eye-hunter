import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { PublicationWorkloadClockReadings } from '../../clock/decode-publication-workload-clock-readings.ts';

import type { PublicationWorkloadStoppedReplica } from './decode-publication-workload-replica-fault-record.ts';
import {
    decodePublicationWorkloadSocketAbsences,
    type PublicationWorkloadSocketAbsence
} from './decode-publication-workload-socket-absences.ts';

/** How long after its replica is healthy again a dropped session may take to be connected again (D1144, ruling 7). */
export const PUBLICATION_WORKLOAD_RECONNECT_BOUND_MS = 45_000;

/**
 * A session whose socket closed between the stop and the replica being healthy again, on the API's clock. Where the
 * replica did not come back, each session whose socket closed after the stop.
 */
export interface PublicationWorkloadDroppedSession {
    readonly agentId: string;
    readonly sessionId: string | null;
    /** How often its socket closed, from the stop until the session was due back. */
    readonly closings: number;
    readonly closedAtEpochMs: number;
    /** When it was open again after the last of these; `null` where its page's log ends before. */
    readonly connectedAgainAtEpochMs: number | null;
    /** The times it was away, added; `null` where the last has no end. */
    readonly awayMs: number | null;
}

/** An agent beside its readings of its clock against the API's. */
export interface PublicationWorkloadPlacedAgent {
    readonly agentId: string;
    readonly clock: PublicationWorkloadClockReadings;
}

export interface PublicationWorkloadSocketEvidence {
    readonly droppedSessions: readonly PublicationWorkloadDroppedSession[];
    /** The agents with a row of their socket that cannot be read: their logs cannot say whether it dropped. */
    readonly unreadAgentIds: readonly string[];
}

export function computePublicationWorkloadDroppedSessions(
    agents: readonly PublicationWorkloadPlacedAgent[],
    eventRows: readonly ApiJsonValue[],
    replica: PublicationWorkloadStoppedReplica
): PublicationWorkloadSocketEvidence {
    const sockets = agents.map((agent) => ({
        agentId: agent.agentId,
        dropped: computeDroppedSession(agent, eventRows, replica)
    }));
    return {
        droppedSessions: sockets.flatMap(({ dropped }) => dropped ?? []),
        unreadAgentIds: sockets.flatMap(({ agentId, dropped }) => dropped === undefined ? [agentId] : [])
    };
}

function computeDroppedSession(
    { agentId, clock }: PublicationWorkloadPlacedAgent,
    eventRows: readonly ApiJsonValue[],
    { stopRequestedAtEpochMs, healthyAtEpochMs }: PublicationWorkloadStoppedReplica
): readonly PublicationWorkloadDroppedSession[] | undefined {
    // A socket closes within milliseconds of the stop, so an inexact clock can place that close before it.
    const earliestAtEpochMs = stopRequestedAtEpochMs - computeClockErrorMs(clock);
    const downUntilEpochMs = healthyAtEpochMs ?? Infinity;
    const absences = decodePublicationWorkloadSocketAbsences(agentId, eventRows);
    if (absences === undefined) {
        return undefined;
    }
    const ofFault = absences.map((absence) => toAbsenceOnApiClock(absence, clock)).filter(({ closedAtEpochMs }) =>
        closedAtEpochMs >= earliestAtEpochMs &&
        closedAtEpochMs <= downUntilEpochMs + PUBLICATION_WORKLOAD_RECONNECT_BOUND_MS
    );
    const first = ofFault.at(0);
    const last = ofFault.at(-1);
    return first === undefined || last === undefined || first.closedAtEpochMs > downUntilEpochMs ? [] : [{
        agentId,
        sessionId: first.sessionId,
        closings: ofFault.length,
        closedAtEpochMs: first.closedAtEpochMs,
        connectedAgainAtEpochMs: last.openedAtEpochMs,
        awayMs: last.openedAtEpochMs === null ? null : ofFault.reduce(
            (total, { closedAtEpochMs, openedAtEpochMs }) =>
                total + (openedAtEpochMs ?? closedAtEpochMs) - closedAtEpochMs,
            0
        )
    }];
}

function toAbsenceOnApiClock(
    { sessionId, closedAtEpochMs, openedAtEpochMs }: PublicationWorkloadSocketAbsence,
    { before: { offsetMs } }: PublicationWorkloadClockReadings
): PublicationWorkloadSocketAbsence {
    return {
        sessionId,
        closedAtEpochMs: closedAtEpochMs + offsetMs,
        openedAtEpochMs: openedAtEpochMs === null ? null : openedAtEpochMs + offsetMs
    };
}

/** What the reading before the window leaves uncertain, and how far the clock may have moved from it since. */
function computeClockErrorMs({ before, after }: PublicationWorkloadClockReadings): number {
    return before.uncertaintyMs +
        (after === null ? 0 : Math.abs(after.offsetMs - before.offsetMs) + after.uncertaintyMs);
}
