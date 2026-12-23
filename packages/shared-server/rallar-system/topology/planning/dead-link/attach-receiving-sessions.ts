import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { compareRtcTopologyIdentifiers } from '../../persistence/rtc-topology-identifiers.ts';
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
 * report it chooses first. Its choice is its previous neighbour in the next plan, so the same room is planned the same.
 */
export function attachReceivingSessions(input: AttachReceivingSessionsInput): NextHopsBySessionId | undefined {
    const nextHopsBySessionId: Record<string, readonly string[]> = { ...input.relayNextHopsBySessionId };
    for (const sessionId of computeReceiversInOrder(input)) {
        const relay = resolveRelay(input, nextHopsBySessionId, sessionId);
        if (relay === undefined) {
            return undefined;
        }
        nextHopsBySessionId[relay] = [...nextHopsBySessionId[relay], sessionId].sort(compareRtcTopologyIdentifiers);
        nextHopsBySessionId[sessionId] = [relay];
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

/**
 * The best relay with a free place: one that did not report the player before one that did, another user than the
 * reporters' before their other tabs, a previous neighbour, the fewest links, the lowest session id.
 */
function resolveRelay(
    input: AttachReceivingSessionsInput,
    nextHopsBySessionId: NextHopsBySessionId,
    sessionId: string
): string | undefined {
    const reports = input.reportsBySessionId.get(sessionId) ?? [];
    const previousNeighbours = input.previousNextHopsBySessionId[sessionId] ?? [];
    return [...input.principalIdByRelaySessionId]
        .filter(([relay]) => nextHopsBySessionId[relay].length < input.degreeLimit)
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
        )[0]?.relay;
}

function compareRanks(left: readonly number[], right: readonly number[]): number {
    return left.map((value, index) => value - right[index]).find((difference) => difference !== 0) ?? 0;
}
