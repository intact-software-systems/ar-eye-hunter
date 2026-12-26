import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import { decodeFiniteNumber, decodeRecord } from '../../../../../runtime/decode-runtime-result-values.ts';
import {
    decodePublicationWorkloadArrivals,
    resolvePublicationWorkloadArrivalRows
} from '../../decode-publication-workload-arrivals.ts';
import { PUBLICATION_WORKLOAD_SENT_AT_FIELD } from '../../to-publication-workload-payload.ts';
import type { PublicationWorkloadAgentClock } from '../compute-publication-workload-clock-report.ts';
import type { PublicationWorkloadVerdict } from '../compute-publication-workload-verdict.ts';
import type { PublicationWorkloadRecordings } from '../recordings/compute-publication-workload-recordings.ts';
import { resolvePublicationWorkloadDistinctEventRows } from '../resolve-publication-workload-distinct-event-rows.ts';

export interface PublicationWorkloadDeliveryFiguresInput {
    readonly verdict: PublicationWorkloadVerdict;
    /** The rows of the run's `events.jsonl`. */
    readonly eventRows: readonly ApiJsonValue[];
}

/** What a run is compared by. The ages are of every copy that reached an agent, all agents' together. */
export interface PublicationWorkloadDeliveryFigures {
    readonly deliveries: number;
    readonly medianMs: number;
    readonly percentile95Ms: number;
    /** The browser pairs whose last known path is relayed. */
    readonly relayedPairs: number;
    /** All agents' together. */
    readonly relayedBytes: number;
    /**
     * What the pages left unknown of their routes: agents that recorded none, pairs whose path no page named, and peers
     * no agent named as its own session. Any of them may have been relayed.
     */
    readonly unrecordedRoutes: number;
}

type PublicationWorkloadRoutes = Pick<
    PublicationWorkloadDeliveryFigures,
    'relayedPairs' | 'relayedBytes' | 'unrecordedRoutes'
>;

/** The agents of a `ws` point connect to each other too, and none of its frames goes that way. */
const NO_ROUTES: PublicationWorkloadRoutes = { relayedPairs: 0, relayedBytes: 0, unrecordedRoutes: 0 };

interface AgentArrivals {
    readonly agentId: string;
    readonly rows: readonly ApiJsonValue[];
    /** `undefined` for an agent that lacks a reading before or after the window. */
    readonly offsetMs: number | undefined;
}

/** The left says why the run cannot be compared. */
export function computePublicationWorkloadDeliveryFigures(
    { verdict, eventRows }: PublicationWorkloadDeliveryFiguresInput
): Either<readonly string[], PublicationWorkloadDeliveryFigures> {
    if (verdict.outcome !== 'passed') {
        return Either.ofLeft([`its verdict is ${verdict.outcome}, not passed`]);
    }
    const agentAges = resolveAgentArrivals(eventRows, verdict.clocks).map(computeAgentAges);
    const issues = EitherCollectors.toListFoldLefts(agentAges).flat();
    const ages = EitherCollectors.toListFoldRights(agentAges).flat().toSorted((left, right) => left - right);
    if (issues.length > 0 || ages.length === 0) {
        return Either.ofLeft(issues.length > 0 ? issues : ['its event log holds no copy of a frame']);
    }
    const routes = verdict.figures.configured.parameters.carrier === 'ws' ? NO_ROUTES : toRoutes(verdict.recordings);
    return Either.ofRight({
        deliveries: ages.length,
        medianMs: resolveQuantile(ages, 0.5),
        percentile95Ms: resolveQuantile(ages, 0.95),
        ...routes
    });
}

function toRoutes({ pairs, agents, unnamedSessions }: PublicationWorkloadRecordings): PublicationWorkloadRoutes {
    return {
        relayedPairs: pairs.filter(({ path }) => path === 'relayed').length,
        relayedBytes: agents.reduce((total, { relayedBytes }) => total + (relayedBytes ?? 0), 0),
        unrecordedRoutes: agents.filter(({ relayedBytes }) => relayedBytes === null).length +
            pairs.filter(({ path }) => path === 'not-recorded').length + unnamedSessions.length
    };
}

function resolveAgentArrivals(
    eventRows: readonly ApiJsonValue[],
    clocks: readonly PublicationWorkloadAgentClock[]
): readonly AgentArrivals[] {
    const distinctRows = resolvePublicationWorkloadDistinctEventRows(eventRows).eventRows;
    const agentIds = new Set(
        distinctRows.map((row) => decodeRecord(row).agentId).filter((agentId) => typeof agentId === 'string')
    );
    return [...agentIds]
        .map((agentId) => ({
            agentId,
            rows: resolvePublicationWorkloadArrivalRows(distinctRows, agentId),
            offsetMs: computeMeanOffsetMs(clocks.find((clock) => clock.agentId === agentId))
        }))
        .filter(({ rows }) => rows.length > 0);
}

function computeMeanOffsetMs(clock: PublicationWorkloadAgentClock | undefined): number | undefined {
    const readings = clock?.readings;
    return readings?.after ? (readings.before.offsetMs + readings.after.offsetMs) / 2 : undefined;
}

function computeAgentAges(
    { agentId, rows, offsetMs }: AgentArrivals
): Either<readonly string[], readonly number[]> {
    if (offsetMs === undefined) {
        return Either.ofLeft([
            `${agentId} lacks a clock reading before or after the window, so its ages cannot be corrected`
        ]);
    }
    return decodePublicationWorkloadArrivals(rows, `the arrivals of ${agentId}`)
        .flatMap<readonly string[], readonly number[]>((issues) => Either.ofLeft(issues), (arrivals) => {
            const sentAtEpochMs = rows.flatMap((row) => decodeSentAtEpochMs(row) ?? []);
            return sentAtEpochMs.length < arrivals.length
                ? Either.ofLeft([`${agentId} logged a frame that states no send time`])
                : Either.ofRight(arrivals.map(({ atEpochMs }, index) => atEpochMs - sentAtEpochMs[index] + offsetMs));
        });
}

function decodeSentAtEpochMs(row: ApiJsonValue): number | undefined {
    const message = decodeRecord(decodeRecord(decodeRecord(row).value).payload);
    return decodeFiniteNumber(decodeRecord(decodeRecord(message.data).payload)[PUBLICATION_WORKLOAD_SENT_AT_FIELD]);
}

/** The value at place floor(fraction * n), counted from 0, as D1397 fixed it: not the nearest rank of `computeNearestRank`. */
function resolveQuantile(ascending: readonly number[], fraction: number): number {
    return ascending[Math.min(ascending.length - 1, Math.floor(fraction * ascending.length))];
}
