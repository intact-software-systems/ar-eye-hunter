import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { compareRtcTopologyIdentifiers } from '../../persistence/rtc-topology-identifiers.ts';
import type { RtcDeadLinkReportInForce } from './rtc-dead-link-report.ts';

type NextHopsBySessionId = RallarOverlayTopologySnapshot['nextHopsBySessionId'];

export interface JoinMeshPartsInput {
    readonly nextHopsBySessionId: NextHopsBySessionId;
    readonly deadLinkReports: readonly RtcDeadLinkReportInForce[];
    readonly degreeLimit: number;
}

/** From this number of users on, whose reports the player did not answer, it is taken to have vanished. */
const USERS_WHO_REPORT_A_VANISHED_PLAYER = 2;

/**
 * Adds the links that a mesh needs for its players to reach each other again, one for each part that fell off. The mesh
 * keeps all its links but where a player has no free place: it gives up a dead link for the new one, or one to a vanished
 * player. The same mesh comes back when it holds together, or when no player can take a link more.
 */
export function joinMeshParts(input: JoinMeshPartsInput): NextHopsBySessionId {
    const [largestPart, ...otherParts] = computeMeshParts(input.nextHopsBySessionId, input.deadLinkReports);
    if (otherParts.length === 0) {
        return input.nextHopsBySessionId;
    }
    const others = otherParts.flatMap((part) => computeLinkEndsInOrder(input, part));
    for (const from of computeLinkEndsInOrder(input, largestPart)) {
        for (const to of others) {
            const joined = addLink(input, from, to);
            if (joined !== undefined) {
                return joinMeshParts({ ...input, nextHopsBySessionId: joined });
            }
        }
    }
    return input.nextHopsBySessionId;
}

/**
 * The parts of a layout whose players still reach each other, the largest first: no message passes over a dead link or
 * through a vanished player. A part in which nobody is known to be there is none, for it needs no messages: each of its
 * players was reported and has not answered.
 */
export function computeMeshParts(
    nextHopsBySessionId: NextHopsBySessionId,
    deadLinkReports: readonly RtcDeadLinkReportInForce[]
): readonly (readonly string[])[] {
    const vanished = computeVanishedSessions(deadLinkReports);
    const unreached = new Set(
        Object.keys(nextHopsBySessionId).filter((sessionId) => !vanished.has(sessionId))
            .sort(compareRtcTopologyIdentifiers)
    );
    const parts: string[][] = [];
    for (const first of unreached) {
        const part = [first];
        unreached.delete(first);
        for (const from of part) {
            const reached = nextHopsBySessionId[from].filter((to) =>
                unreached.has(to) && !isDeadLink(deadLinkReports, from, to)
            );
            reached.forEach((to) => unreached.delete(to));
            part.push(...reached);
        }
        parts.push(part);
    }
    return parts
        .filter((part) => part.some((sessionId) => !isUnansweredPlayer(deadLinkReports, sessionId)))
        .sort((left, right) => right.length - left.length);
}

function computeVanishedSessions(deadLinkReports: readonly RtcDeadLinkReportInForce[]): ReadonlySet<string> {
    const usersBySessionId = new Map<string, Set<string>>();
    for (const { reportedSessionId, reporterPrincipalId } of deadLinkReports.filter((report) => !report.answered)) {
        const users = usersBySessionId.get(reportedSessionId) ?? new Set();
        usersBySessionId.set(reportedSessionId, users.add(reporterPrincipalId));
    }
    return new Set(
        [...usersBySessionId]
            .filter(([, users]) => users.size >= USERS_WHO_REPORT_A_VANISHED_PLAYER)
            .map(([sessionId]) => sessionId)
    );
}

function isDeadLink(deadLinkReports: readonly RtcDeadLinkReportInForce[], from: string, to: string): boolean {
    return deadLinkReports.some(({ reporterSessionId, reportedSessionId }) =>
        (reporterSessionId === from && reportedSessionId === to) ||
        (reporterSessionId === to && reportedSessionId === from)
    );
}

function isUnansweredPlayer(deadLinkReports: readonly RtcDeadLinkReportInForce[], sessionId: string): boolean {
    return deadLinkReports.some((report) => report.reportedSessionId === sessionId && !report.answered);
}

/**
 * The players of a part, the best end for a new link first: one that nobody reported without an answer, then the fewest
 * links, then the lowest session id.
 */
function computeLinkEndsInOrder(
    { nextHopsBySessionId, deadLinkReports }: JoinMeshPartsInput,
    part: readonly string[]
): readonly string[] {
    const countLinks = (sessionId: string): number => nextHopsBySessionId[sessionId].length;
    return part.toSorted((left, right) =>
        Number(isUnansweredPlayer(deadLinkReports, left)) - Number(isUnansweredPlayer(deadLinkReports, right)) ||
        countLinks(left) - countLinks(right) ||
        compareRtcTopologyIdentifiers(left, right)
    );
}

/** The layout with the new link; undefined when an end has no place for it, or when the link itself is known to be dead. */
function addLink(input: JoinMeshPartsInput, from: string, to: string): NextHopsBySessionId | undefined {
    if (isDeadLink(input.deadLinkReports, from, to)) {
        return undefined;
    }
    const linked = {
        ...input.nextHopsBySessionId,
        [from]: [...input.nextHopsBySessionId[from], to].sort(compareRtcTopologyIdentifiers),
        [to]: [...input.nextHopsBySessionId[to], from].sort(compareRtcTopologyIdentifiers)
    };
    const withFreedPlace = freePlace(input, linked, from);
    return withFreedPlace && freePlace(input, withFreedPlace, to);
}

/**
 * Takes one useless link from a player over the limit, but none without which a player would be left out of the layout. A
 * dead link goes before one to a player taken to have vanished, for that player may still be there.
 */
function freePlace(
    { deadLinkReports, degreeLimit }: JoinMeshPartsInput,
    nextHopsBySessionId: NextHopsBySessionId,
    sessionId: string
): NextHopsBySessionId | undefined {
    if (nextHopsBySessionId[sessionId].length <= degreeLimit) {
        return nextHopsBySessionId;
    }
    const vanished = computeVanishedSessions(deadLinkReports);
    const neighbours = nextHopsBySessionId[sessionId];
    return [
        ...neighbours.filter((neighbour) => isDeadLink(deadLinkReports, sessionId, neighbour)),
        ...neighbours.filter((neighbour) => vanished.has(neighbour))
    ]
        .map((neighbour) => ({
            ...nextHopsBySessionId,
            [sessionId]: neighbours.filter((nextHop) => nextHop !== neighbour),
            [neighbour]: nextHopsBySessionId[neighbour].filter((nextHop) => nextHop !== sessionId)
        }))
        .find((candidate) => computeMeshParts(candidate, []).length === 1);
}
