import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { compareRtcTopologyIdentifiers } from '../../persistence/rtc-topology-identifiers.ts';
import { computeTopologyHopLevels } from '../compute-topology-hop-levels.ts';
import type { RtcDeadLinkReport } from './rtc-dead-link-report.ts';

type NextHopsBySessionId = RallarOverlayTopologySnapshot['nextHopsBySessionId'];

/** The players that only receive, and what decides the one neighbour each of them gets. */
export interface ReceivingSessions {
    readonly reportsBySessionId: ReadonlyMap<string, readonly RtcDeadLinkReport[]>;
    readonly previousNextHopsBySessionId: NextHopsBySessionId;
    /** Every player that passes messages on, with its user. */
    readonly principalIdByRelaySessionId: ReadonlyMap<string, string>;
}

export interface AttachReceivingSessionsInput {
    readonly receiving: ReceivingSessions;
    /** The layout of the players that pass messages on. */
    readonly relayNextHopsBySessionId: NextHopsBySessionId;
    readonly rootSessionId: string | undefined;
    readonly degreeLimit: number;
}

interface NeighbourRankingInput {
    readonly receiving: ReceivingSessions;
    readonly sessionId: string;
    readonly nextHopsBySessionId: NextHopsBySessionId;
    readonly hopsFromRootBySessionId: ReadonlyMap<string, number>;
}

/** Gives each receiving player its one link, in session id order; undefined when one of them has no place left. */
export function attachReceivingSessions(
    input: AttachReceivingSessionsInput
): Record<string, readonly string[]> | undefined {
    const { receiving, relayNextHopsBySessionId, degreeLimit } = input;
    const hopsFromRootBySessionId = computeHopsFromRoot(relayNextHopsBySessionId, input.rootSessionId);
    const nextHopsBySessionId: Record<string, readonly string[]> = { ...relayNextHopsBySessionId };
    const linkBySessionId: Record<string, readonly string[]> = {};
    for (const sessionId of [...receiving.reportsBySessionId.keys()].sort(compareRtcTopologyIdentifiers)) {
        const neighbour = computeRankedNeighbours({
            receiving,
            sessionId,
            nextHopsBySessionId,
            hopsFromRootBySessionId
        })
            .find((candidate) => nextHopsBySessionId[candidate].length < degreeLimit);
        if (neighbour === undefined) {
            return undefined;
        }
        nextHopsBySessionId[neighbour] = [...nextHopsBySessionId[neighbour], sessionId]
            .sort(compareRtcTopologyIdentifiers);
        linkBySessionId[sessionId] = [neighbour];
    }
    return { ...nextHopsBySessionId, ...linkBySessionId };
}

/** The previous neighbour a receiving player keeps first, so a reported leader's tree is rooted where it hangs. */
export function resolveKeptNeighbour(
    receiving: ReceivingSessions,
    sessionId: string
): string | undefined {
    const previousNeighbours = receiving.previousNextHopsBySessionId[sessionId] ?? [];
    return computeRankedNeighbours({
        receiving,
        sessionId,
        nextHopsBySessionId: Object.fromEntries(
            [...receiving.principalIdByRelaySessionId.keys()].map((relay) => [relay, []])
        ),
        hopsFromRootBySessionId: new Map()
    }).find((candidate) => previousNeighbours.includes(candidate));
}

/**
 * The players that did not report this one, best first: another user than the reporters', then a previous neighbour by
 * session id, then the nearest to the root and the one with the fewest links. Its choice is a previous neighbour in the
 * next plan, so the same room plans the same layout again.
 */
function computeRankedNeighbours(input: NeighbourRankingInput): readonly string[] {
    const { receiving, sessionId, nextHopsBySessionId, hopsFromRootBySessionId } = input;
    const reports = receiving.reportsBySessionId.get(sessionId) ?? [];
    const reporterSessionIds = new Set(reports.map((report) => report.reporterSessionId));
    const reporterPrincipalIds = new Set(reports.map((report) => report.reporterPrincipalId));
    const previousNeighbours = new Set(receiving.previousNextHopsBySessionId[sessionId] ?? []);
    return Object.keys(nextHopsBySessionId)
        .filter((candidate) => !reporterSessionIds.has(candidate))
        .map((candidate) => {
            const sharesReporter = reporterPrincipalIds.has(receiving.principalIdByRelaySessionId.get(candidate) ?? '');
            const placement = previousNeighbours.has(candidate)
                ? [0, 0, 0]
                : [1, hopsFromRootBySessionId.get(candidate) ?? 0, nextHopsBySessionId[candidate].length];
            return { candidate, rank: [sharesReporter ? 1 : 0, ...placement] };
        })
        .sort((left, right) =>
            compareRanks(left.rank, right.rank) || compareRtcTopologyIdentifiers(left.candidate, right.candidate)
        )
        .map(({ candidate }) => candidate);
}

function compareRanks(left: readonly number[], right: readonly number[]): number {
    const firstDifference = left.findIndex((value, index) => value !== right[index]);
    return firstDifference === -1 ? 0 : left[firstDifference] - right[firstDifference];
}

function computeHopsFromRoot(
    nextHopsBySessionId: NextHopsBySessionId,
    rootSessionId: string | undefined
): ReadonlyMap<string, number> {
    if (rootSessionId === undefined) {
        return new Map();
    }
    const levels = computeTopologyHopLevels((sessionId) => nextHopsBySessionId[sessionId] ?? [], rootSessionId);
    return new Map(levels.flatMap((level, hops) => level.map((sessionId) => [sessionId, hops] as const)));
}
