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
    readonly degreeLimit: number;
    readonly plan: RtcTopologyPlanner.PlanInput;
    readonly deadLinkReports: readonly RtcDeadLinkReport[];
}

type ReportsBySessionId = ReadonlyMap<string, readonly RtcDeadLinkReport[]>;

/**
 * Plans the players that pass messages on, then hangs each reported player on one of them. When places run out, half of
 * the reported players get their role back, those with the oldest reports, and the room is planned again. With every
 * role back the plan is the one without reports, so a report never leaves a player out.
 */
export function computeTopologyPlanWithDeadLinks(
    input: ComputeTopologyPlanWithDeadLinksInput
): ComputedRtcTopologyPlan {
    let receivers = computeReportedSessions(input.plan.group, input.deadLinkReports);
    while (receivers.length > 0) {
        const plan = computePlanWithReceivers(input, new Map(receivers));
        if (plan !== undefined) {
            return plan;
        }
        receivers = receivers.slice(Math.max(1, Math.floor(receivers.length / 2)));
    }
    return computeRtcTopologyPlan(input.serviceOptions, input.plan);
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
    const { group, previous, nowEpochMs } = input.plan;
    const relays = group.activeSessions.filter((session) => !reportsBySessionId.has(session.sessionId));
    const relayPlan = computeRtcTopologyPlan(input.serviceOptions, {
        ...input.plan,
        group: { ...group, activeSessions: relays },
        previous: withoutReceivers(previous, reportsBySessionId),
        wholeRoom: group
    });
    const nextHopsBySessionId = attachReceivingSessions({
        reportsBySessionId,
        principalIdByRelaySessionId: new Map(relays.map((session) => [session.sessionId, session.principalId])),
        relayNextHopsBySessionId: relayPlan.snapshot.nextHopsBySessionId,
        previousNextHopsBySessionId: previous?.state === 'active' ? previous.nextHopsBySessionId : {},
        degreeLimit: input.degreeLimit
    });
    if (nextHopsBySessionId === undefined) {
        return undefined;
    }
    const plan = planRallarRtcTopologySnapshot({
        group,
        previous,
        topology: relayPlan.snapshot.topology,
        nextHopsBySessionId,
        derivation: relayPlan.derivation,
        heldReshapeReasons: relayPlan.heldReshapeReasons,
        degreeLimit: input.degreeLimit,
        nowEpochMs
    });
    return { ...plan, planningObservation: { ...relayPlan.planningObservation, resultChanged: plan.changed } };
}

/**
 * The previous layout as the relays' plan evolves it. A reported player with one link passes nothing on, so it goes
 * without a change; one that still passes messages on stays, and the plan repairs the layout around it as for a leave.
 */
function withoutReceivers(
    previous: RallarOverlayTopologySnapshot | undefined,
    reportsBySessionId: ReportsBySessionId
): RallarOverlayTopologySnapshot | undefined {
    if (previous?.state !== 'active') {
        return previous;
    }
    const isReceiver = (sessionId: string): boolean =>
        reportsBySessionId.has(sessionId) && (previous.nextHopsBySessionId[sessionId] ?? []).length <= 1;
    const activeSessionIds = previous.activeSessionIds.filter((sessionId) => !isReceiver(sessionId));
    return {
        ...previous,
        activeSessionIds,
        nextHopsBySessionId: Object.fromEntries(activeSessionIds.map((sessionId) => [
            sessionId,
            (previous.nextHopsBySessionId[sessionId] ?? []).filter((nextHop) => !isReceiver(nextHop))
        ]))
    };
}
