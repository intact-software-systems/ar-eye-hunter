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
import { joinMeshParts } from './join-mesh-parts.ts';
import type { RtcDeadLinkReport, RtcDeadLinkReportInForce } from './rtc-dead-link-report.ts';

export interface ComputeTopologyPlanWithDeadLinksInput {
    readonly serviceOptions: RallarRtcTopologyServiceOptions;
    readonly plan: RtcTopologyPlanner.PlanInput;
    readonly deadLinkReports: readonly RtcDeadLinkReportInForce[];
}

type ReportsBySessionId = ReadonlyMap<string, readonly RtcDeadLinkReport[]>;

/**
 * Plans the players that pass messages on, then hangs each reported player on one of them. When places run out, half of
 * the reported players get their role back, those with the oldest reports, and the room is planned again. With every
 * role back the plan is the one without reports, so a report never leaves a player out.
 *
 * That is how a tree follows the reports. A mesh has other ways, so it follows them only when it would fall apart
 * otherwise, and gets the missing links alone: no player loses its role. A plan from new delay measurements can take them
 * away again once no report counts any more, so a mesh also follows the reports whose next one may be on its way. Every
 * player of a star is linked to every other, so no layout can add a way.
 */
export function computeTopologyPlanWithDeadLinks(
    input: ComputeTopologyPlanWithDeadLinksInput
): ComputedRtcTopologyPlan {
    const planWithoutReports = computeRtcTopologyPlan(input.serviceOptions, input.plan);
    if (planWithoutReports.snapshot.topology === 'mesh') {
        return computeMeshPlanWithDeadLinks(input, planWithoutReports);
    }
    if (planWithoutReports.snapshot.topology !== 'tree') {
        return planWithoutReports;
    }
    let receivers = computeReportedSessions(
        input.plan.group,
        input.deadLinkReports.filter((report) => !report.ended)
    );
    while (receivers.length > 0) {
        const plan = computePlanWithReceivers(input, new Map(receivers));
        if (plan !== undefined) {
            return plan.snapshot.topology === 'tree' ? plan : planWithoutReports;
        }
        receivers = receivers.slice(Math.max(1, Math.floor(receivers.length / 2)));
    }
    return planWithoutReports;
}

function computeMeshPlanWithDeadLinks(
    input: ComputeTopologyPlanWithDeadLinksInput,
    planWithoutReports: ComputedRtcTopologyPlan
): ComputedRtcTopologyPlan {
    const { nextHopsBySessionId, degreeLimit } = planWithoutReports.snapshot;
    const joined = joinMeshParts({ nextHopsBySessionId, deadLinkReports: input.deadLinkReports, degreeLimit });
    return joined === nextHopsBySessionId ? planWithoutReports : toWholeRoomPlan(input, planWithoutReports, joined);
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
    reportsBySessionId: ReportsBySessionId
): ComputedRtcTopologyPlan | undefined {
    const { group, previous } = input.plan;
    const relays = group.activeSessions.filter((session) => !reportsBySessionId.has(session.sessionId));
    const relayPlan = computeRtcTopologyPlan(input.serviceOptions, {
        ...input.plan,
        group: { ...group, activeSessions: relays },
        previous: withoutLinkEnds(previous, new Set(reportsBySessionId.keys())),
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

/** The plan with other next hops, or the plan of a part of the room, as the whole room's against the previous layout. */
function toWholeRoomPlan(
    input: ComputeTopologyPlanWithDeadLinksInput,
    basePlan: ComputedRtcTopologyPlan,
    nextHopsBySessionId: RallarOverlayTopologySnapshot['nextHopsBySessionId']
): ComputedRtcTopologyPlan {
    const { group, previous, nowEpochMs } = input.plan;
    const { topology, degreeLimit } = basePlan.snapshot;
    const plan = planRallarRtcTopologySnapshot({
        group,
        previous,
        topology,
        nextHopsBySessionId,
        derivation: basePlan.derivation,
        heldReshapeReasons: basePlan.heldReshapeReasons,
        degreeLimit,
        nowEpochMs
    });
    return { ...plan, planningObservation: { ...basePlan.planningObservation, resultChanged: plan.changed } };
}

/**
 * The previous layout without those of the given players that have one link: they pass nothing on, so they go without a
 * change for the others. One with more links still passes messages on, and the plan repairs the layout around it as for a
 * leave.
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
