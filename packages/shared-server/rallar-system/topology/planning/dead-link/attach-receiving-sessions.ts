import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { compareRtcTopologyIdentifiers } from '../../persistence/rtc-topology-identifiers.ts';
import { computeTopologyHopLevels } from '../compute-topology-hop-levels.ts';
import type { RtcDeadLinkReport } from './rtc-dead-link-report.ts';

type NextHopsBySessionId = RallarOverlayTopologySnapshot['nextHopsBySessionId'];

export interface AttachReceivingSessionsInput {
    /** The players that only receive, with the reports about each. */
    readonly reportsBySessionId: ReadonlyMap<string, readonly RtcDeadLinkReport[]>;
    /** Every player that passes messages on, with its user. */
    readonly principalIdByRelaySessionId: ReadonlyMap<string, string>;
    /** The layout of the players that pass messages on. */
    readonly relayNextHopsBySessionId: NextHopsBySessionId;
    readonly previousNextHopsBySessionId: NextHopsBySessionId;
    readonly degreeLimit: number;
}

/**
 * Gives each receiving player its one link; undefined when the places run out. A player with fewer relays that did not
 * report it chooses first. It keeps its link in the next plan: its relay is a previous neighbour then.
 */
export function attachReceivingSessions(input: AttachReceivingSessionsInput): NextHopsBySessionId | undefined {
    let nextHopsBySessionId: NextHopsBySessionId | undefined = input.relayNextHopsBySessionId;
    for (const sessionId of computeReceiversInOrder(input)) {
        nextHopsBySessionId = attachReceivingSession(input, nextHopsBySessionId, sessionId);
        if (nextHopsBySessionId === undefined) {
            return undefined;
        }
    }
    return nextHopsBySessionId;
}

function computeReceiversInOrder(input: AttachReceivingSessionsInput): readonly string[] {
    const countReportingRelays = (reports: readonly RtcDeadLinkReport[]): number =>
        new Set(
            reports.map((report) => report.reporterSessionId)
                .filter((reporter) => input.principalIdByRelaySessionId.has(reporter))
        ).size;
    return [...input.reportsBySessionId]
        .map(([sessionId, reports]) => ({ sessionId, reportingRelays: countReportingRelays(reports) }))
        .sort((left, right) =>
            right.reportingRelays - left.reportingRelays ||
            compareRtcTopologyIdentifiers(left.sessionId, right.sessionId)
        )
        .map(({ sessionId }) => sessionId);
}

function attachReceivingSession(
    input: AttachReceivingSessionsInput,
    nextHopsBySessionId: NextHopsBySessionId,
    sessionId: string
): NextHopsBySessionId | undefined {
    for (const relay of computeRelaysInOrder(input, nextHopsBySessionId, sessionId)) {
        const withPlace = computeNextHopsWithPlace(input, nextHopsBySessionId, relay);
        if (withPlace !== undefined) {
            return {
                ...withPlace,
                [relay]: [...withPlace[relay], sessionId].sort(compareRtcTopologyIdentifiers),
                [sessionId]: [relay]
            };
        }
    }
    return undefined;
}

/**
 * The relays, best first: one that did not report the player before one that did, another user than the reporters'
 * before their other tabs, a previous neighbour, the fewest links, the lowest session id.
 */
function computeRelaysInOrder(
    input: AttachReceivingSessionsInput,
    nextHopsBySessionId: NextHopsBySessionId,
    sessionId: string
): readonly string[] {
    const reports = input.reportsBySessionId.get(sessionId) ?? [];
    const previousNeighbours = input.previousNextHopsBySessionId[sessionId] ?? [];
    return [...input.principalIdByRelaySessionId]
        .map(([relay, principalId]) => ({
            relay,
            rank: [
                Number(reports.some((report) => report.reporterSessionId === relay)),
                Number(reports.some((report) => report.reporterPrincipalId === principalId)),
                Number(!previousNeighbours.includes(relay)),
                nextHopsBySessionId[relay].length
            ]
        }))
        .sort((left, right) =>
            compareRanks(left.rank, right.rank) || compareRtcTopologyIdentifiers(left.relay, right.relay)
        )
        .map(({ relay }) => relay);
}

/**
 * The layout with a free place at the relay. A full relay ends a link that the others stay connected without, first one
 * the repair has just made; undefined when it has none.
 */
function computeNextHopsWithPlace(
    input: AttachReceivingSessionsInput,
    nextHopsBySessionId: NextHopsBySessionId,
    relay: string
): NextHopsBySessionId | undefined {
    const neighbours = nextHopsBySessionId[relay];
    if (neighbours.length < input.degreeLimit) {
        return nextHopsBySessionId;
    }
    const previousNeighbours = input.previousNextHopsBySessionId[relay] ?? [];
    const spare = [
        ...neighbours.filter((neighbour) => !previousNeighbours.includes(neighbour)),
        ...neighbours.filter((neighbour) => previousNeighbours.includes(neighbour))
    ].find((neighbour) => isConnectedWithoutLink(nextHopsBySessionId, relay, neighbour));
    return spare === undefined ? undefined : {
        ...nextHopsBySessionId,
        [relay]: neighbours.filter((neighbour) => neighbour !== spare),
        [spare]: nextHopsBySessionId[spare].filter((neighbour) => neighbour !== relay)
    };
}

function isConnectedWithoutLink(nextHopsBySessionId: NextHopsBySessionId, from: string, to: string): boolean {
    const neighboursOf = (sessionId: string): readonly string[] =>
        nextHopsBySessionId[sessionId].filter((neighbour) => sessionId !== from || neighbour !== to);
    return computeTopologyHopLevels(neighboursOf, from).flat().includes(to);
}

function compareRanks(left: readonly number[], right: readonly number[]): number {
    return left.map((value, index) => value - right[index]).find((difference) => difference !== 0) ?? 0;
}
