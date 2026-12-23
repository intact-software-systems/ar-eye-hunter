import { readGroupMemberSessionIds } from '@shared/api/group-client-views.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { compareRtcTopologyIdentifiers } from '../../persistence/rtc-topology-identifiers.ts';
import type { RallarRtcTopologyServiceOptions } from '../../runtime/rallar-rtc-topology-service.ts';
import { planRallarRtcTopologySnapshot } from '../plan-rallar-rtc-topology-snapshot.ts';
import {
    computeRtcTopologyPlan,
    type ComputedRtcTopologyPlan,
    type RtcTopologyPlanner
} from '../rtc-topology-planner.ts';
import { attachReceivingSessions } from './attach-receiving-sessions.ts';
import type { RtcDeadLinkReport } from './rtc-dead-link-report.ts';

export interface ComputeTopologyPlanWithDeadLinksInput {
    readonly serviceOptions: RallarRtcTopologyServiceOptions;
    readonly plan: RtcTopologyPlanner.PlanInput;
    readonly deadLinkReports: readonly RtcDeadLinkReport[];
    /** The players about whom a report has ended that the previous layout may have been planned with. */
    readonly deadLinkEndSessionIds: readonly string[];
}

type ReportsBySessionId = ReadonlyMap<string, readonly RtcDeadLinkReport[]>;

/**
 * Plans the players that pass messages on, then hangs each reported player on one of them. When places run out, half of
 * the reported players get their role back, those with the oldest reports, and the room is planned again. With every
 * role back the plan is the one without reports, so a report never leaves a player out.
 *
 * A player whose report has ended goes through the same plan as one that joins: evolved from a layout where it has one
 * link, a mesh would leave it with that one. A room with neither kind of player is planned as if reports did not exist.
 */
export function computeTopologyPlanWithDeadLinks(
    input: ComputeTopologyPlanWithDeadLinksInput
): ComputedRtcTopologyPlan {
    const returning = computeRejoiningSessions(input);
    let receivers = computeReportedSessions(input.plan.group, input.deadLinkReports);
    while (receivers.length > 0) {
        const plan = computePlanWithReceivers(input, returning, new Map(receivers));
        if (plan !== undefined) {
            return plan;
        }
        receivers = receivers.slice(Math.max(1, Math.floor(receivers.length / 2)));
    }
    if (returning.length === 0) {
        return computeRtcTopologyPlan(input.serviceOptions, input.plan);
    }
    const plan = computeRtcTopologyPlan(input.serviceOptions, {
        ...input.plan,
        previous: withoutLinkEnds(input.plan.previous, new Set(returning))
    });
    return toWholeRoomPlan(input, plan, plan.snapshot.nextHopsBySessionId);
}

/** Only a mesh gives a player that joins more than the one link a reported player has. */
function computeRejoiningSessions(input: ComputeTopologyPlanWithDeadLinksInput): readonly string[] {
    const reportedSessionIds = new Set(input.deadLinkReports.map((report) => report.reportedSessionId));
    return input.plan.previous?.topology === 'mesh'
        ? input.deadLinkEndSessionIds.filter((sessionId) => !reportedSessionIds.has(sessionId))
        : [];
}

/** The reported players of the plan with their reports, in the order they get their role back. */
function computeReportedSessions(
    group: GroupSnapshot,
    deadLinkReports: readonly RtcDeadLinkReport[]
): readonly (readonly [string, readonly RtcDeadLinkReport[]])[] {
    const oldestAcceptedAt = (reports: readonly RtcDeadLinkReport[]): number =>
        Math.min(...reports.map((report) => report.acceptedAtEpochMs));
    return readGroupMemberSessionIds(group)
        .map((sessionId) =>
            [
                sessionId,
                deadLinkReports.filter((report) => report.reportedSessionId === sessionId)
            ] as const
        )
        .filter(([, reports]) => reports.length > 0)
        .sort(([left, leftReports], [right, rightReports]) =>
            oldestAcceptedAt(leftReports) - oldestAcceptedAt(rightReports) ||
            compareRtcTopologyIdentifiers(left, right)
        );
}

function computePlanWithReceivers(
    input: ComputeTopologyPlanWithDeadLinksInput,
    returning: readonly string[],
    reportsBySessionId: ReportsBySessionId
): ComputedRtcTopologyPlan | undefined {
    const { group, previous } = input.plan;
    const relays = group.activeSessions.filter((session) => !reportsBySessionId.has(session.sessionId));
    const relayPlan = computeRtcTopologyPlan(input.serviceOptions, {
        ...input.plan,
        group: { ...group, activeSessions: relays },
        previous: withoutLinkEnds(previous, new Set([...returning, ...reportsBySessionId.keys()])),
        wholeRoom: group
    });
    const nextHopsBySessionId = attachReceivingSessions({
        reportsBySessionId,
        principalIdByRelaySessionId: new Map(relays.map((session) => [session.sessionId, session.principalId])),
        relayNextHopsBySessionId: relayPlan.snapshot.nextHopsBySessionId,
        previousNextHopsBySessionId: previous?.state === 'active' ? previous.nextHopsBySessionId : {},
        degreeLimit: relayPlan.snapshot.degreeLimit
    });
    return nextHopsBySessionId === undefined ? undefined : toWholeRoomPlan(input, relayPlan, nextHopsBySessionId);
}

/** The plan of a part of the room, or from a part of the previous layout, as the whole room's against that layout. */
function toWholeRoomPlan(
    input: ComputeTopologyPlanWithDeadLinksInput,
    partPlan: ComputedRtcTopologyPlan,
    nextHopsBySessionId: RallarOverlayTopologySnapshot['nextHopsBySessionId']
): ComputedRtcTopologyPlan {
    const { group, previous, nowEpochMs } = input.plan;
    const { topology, degreeLimit } = partPlan.snapshot;
    const plan = planRallarRtcTopologySnapshot({
        group,
        previous,
        topology,
        nextHopsBySessionId,
        derivation: partPlan.derivation,
        heldReshapeReasons: partPlan.heldReshapeReasons,
        degreeLimit,
        nowEpochMs
    });
    return { ...plan, planningObservation: { ...partPlan.planningObservation, resultChanged: plan.changed } };
}

/**
 * The previous layout without those of the given players that have one link: they pass nothing on, so they go without a
 * change for the others. One with more links stays: a reported player still passes messages on then and the plan repairs
 * the layout around it as for a leave, and a returning one needs nothing.
 */
function withoutLinkEnds(
    previous: RallarOverlayTopologySnapshot | undefined,
    sessionIds: ReadonlySet<string>
): RallarOverlayTopologySnapshot | undefined {
    if (previous?.state !== 'active') {
        return previous;
    }
    const isLinkEnd = (sessionId: string): boolean =>
        sessionIds.has(sessionId) && (previous.nextHopsBySessionId[sessionId] ?? []).length <= 1;
    const activeSessionIds = previous.activeSessionIds.filter((sessionId) => !isLinkEnd(sessionId));
    return {
        ...previous,
        activeSessionIds,
        nextHopsBySessionId: Object.fromEntries(activeSessionIds.map((sessionId) => [
            sessionId,
            (previous.nextHopsBySessionId[sessionId] ?? []).filter((nextHop) => !isLinkEnd(nextHop))
        ]))
    };
}
