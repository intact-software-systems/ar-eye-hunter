import { validateGroupTopologyNextHops } from '@shared-graph/group-topology-validation.ts';
import { readGroupMemberSessionIds } from '@shared/api/group-client-views.ts';
import { resolveRallarGroupLeaderSessionId } from '@shared/api/group-director.ts';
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
import {
    attachReceivingSessions,
    resolveKeptNeighbour,
    type ReceivingSessions
} from './attach-receiving-sessions.ts';
import type { RtcDeadLinkReport } from './rtc-dead-link-report.ts';

export interface ComputeTopologyPlanWithDeadLinksInput {
    readonly serviceOptions: RallarRtcTopologyServiceOptions;
    readonly degreeLimit: number;
    readonly plan: RtcTopologyPlanner.PlanInput;
    readonly deadLinkReports: readonly RtcDeadLinkReport[];
}

type ReportedSessions = readonly (readonly [string, readonly RtcDeadLinkReport[]])[];

interface RoleRestoringPlan {
    readonly plan: ComputedRtcTopologyPlan;
    readonly restoredCount: number;
}

/**
 * Plans the players that pass messages on, then hangs each reported player on one of them. When a reported player has
 * no place, the player with the oldest report gets its role back and the room is planned again; with every role back
 * the plan is the one without reports, so a report never leaves a player out and never fails a plan.
 */
export function computeTopologyPlanWithDeadLinks(
    input: ComputeTopologyPlanWithDeadLinksInput
): ComputedRtcTopologyPlan {
    const reported = computeReportedSessions(input.plan.group, input.deadLinkReports);
    const { plan, restoredCount } = computeRoleRestoringPlan(input, reported);
    return restoredCount === 0 ? plan : computeSettledPlan(input, reported, plan);
}

function computeRoleRestoringPlan(
    input: ComputeTopologyPlanWithDeadLinksInput,
    reported: ReportedSessions
): RoleRestoringPlan {
    for (let restoredCount = 0; restoredCount < reported.length; restoredCount += 1) {
        const plan = computePlanWithReceivers(input, new Map(reported.slice(restoredCount)));
        if (plan !== undefined) {
            return { plan, restoredCount };
        }
    }
    return { plan: computeRtcTopologyPlan(input.serviceOptions, input.plan), restoredCount: reported.length };
}

/**
 * Which places are free depends on the layout a plan starts from, so a role given back once may not be needed the next
 * time. The room is planned on its own result until that stands, or an unchanged room would get another layout later.
 */
function computeSettledPlan(
    input: ComputeTopologyPlanWithDeadLinksInput,
    reported: ReportedSessions,
    firstPlan: ComputedRtcTopologyPlan
): ComputedRtcTopologyPlan {
    let settled = firstPlan;
    for (let pass = 0; pass < reported.length && settled.changed; pass += 1) {
        settled = computeRoleRestoringPlan({
            ...input,
            plan: {
                ...input.plan,
                previous: settled.snapshot,
                updateOptions: { ...input.plan.updateOptions, planningIntent: 'membership-delta' }
            }
        }, reported).plan;
    }
    return toRoomPlan(input, firstPlan, settled.snapshot);
}

/** The room's plan with the given layout, made from the previous one the way `planned` was. */
function toRoomPlan(
    input: ComputeTopologyPlanWithDeadLinksInput,
    planned: ComputedRtcTopologyPlan,
    layout: Pick<RallarOverlayTopologySnapshot, 'topology' | 'nextHopsBySessionId'>
): ComputedRtcTopologyPlan {
    const result = planRallarRtcTopologySnapshot({
        group: input.plan.group,
        previous: input.plan.previous,
        topology: layout.topology,
        nextHopsBySessionId: layout.nextHopsBySessionId,
        derivation: planned.derivation,
        heldReshapeReasons: planned.heldReshapeReasons,
        degreeLimit: input.degreeLimit,
        nowEpochMs: input.plan.nowEpochMs
    });
    return { ...result, planningObservation: { ...planned.planningObservation, resultChanged: result.changed } };
}

/** The reported players of the plan with their reports, in the order they get their role back. */
function computeReportedSessions(
    group: GroupSnapshot,
    deadLinkReports: readonly RtcDeadLinkReport[]
): ReportedSessions {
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
    reportsBySessionId: ReceivingSessions['reportsBySessionId']
): ComputedRtcTopologyPlan | undefined {
    const { plan, degreeLimit } = input;
    const { group, previous } = plan;
    const relays = group.activeSessions.filter((session) => !reportsBySessionId.has(session.sessionId));
    const relaySessionIds = relays.map((session) => session.sessionId);
    if (!canHoldReceivers(relaySessionIds, reportsBySessionId, degreeLimit)) {
        return undefined;
    }
    const receiving: ReceivingSessions = {
        reportsBySessionId,
        previousNextHopsBySessionId: previous?.state === 'active' ? previous.nextHopsBySessionId : {},
        principalIdByRelaySessionId: new Map(relays.map((session) => [session.sessionId, session.principalId]))
    };
    const rootSessionId = resolveRelayRoot(group, receiving);
    const relayPlan = computeRtcTopologyPlan(input.serviceOptions, {
        ...plan,
        group: { ...group, activeSessions: relays },
        previous: withoutReceivers(previous, reportsBySessionId),
        relaysOf: { group, rootSessionId }
    });
    const nextHopsBySessionId = attachReceivingSessions({
        receiving,
        relayNextHopsBySessionId: relayPlan.snapshot.nextHopsBySessionId,
        rootSessionId,
        degreeLimit
    });
    if (nextHopsBySessionId === undefined || !isValidLayout(group, nextHopsBySessionId, degreeLimit)) {
        return undefined;
    }
    return toRoomPlan(input, relayPlan, { topology: relayPlan.snapshot.topology, nextHopsBySessionId });
}

/** A leader that only receives stays the leader: the relays' tree is rooted at the player it hangs on. */
function resolveRelayRoot(group: GroupSnapshot, receiving: ReceivingSessions): string | undefined {
    const leaderSessionId = resolveRallarGroupLeaderSessionId(group);
    return leaderSessionId !== undefined && receiving.reportsBySessionId.has(leaderSessionId)
        ? resolveKeptNeighbour(receiving, leaderSessionId)
        : leaderSessionId;
}

/** Whether a connected layout of the relays can hold the receivers at all, asked before one is planned. */
function canHoldReceivers(
    relaySessionIds: readonly string[],
    reportsBySessionId: ReceivingSessions['reportsBySessionId'],
    degreeLimit: number
): boolean {
    const mostFreePlaces = relaySessionIds.length * degreeLimit - 2 * (relaySessionIds.length - 1);
    return relaySessionIds.length > 0 && mostFreePlaces >= reportsBySessionId.size &&
        [...reportsBySessionId.values()].every((reports) =>
            relaySessionIds.some((relay) => !reports.some((report) => report.reporterSessionId === relay))
        );
}

/**
 * The previous layout as the relays' plan evolves it. A reported player with one link passes nothing on, so it goes
 * without a change; one that still passes messages on stays, and the plan repairs the layout around it as for a leave.
 */
function withoutReceivers(
    previous: RallarOverlayTopologySnapshot | undefined,
    reportsBySessionId: ReceivingSessions['reportsBySessionId']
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

function isValidLayout(
    group: GroupSnapshot,
    nextHopsBySessionId: Readonly<Record<string, readonly string[]>>,
    degreeLimit: number
): boolean {
    return validateGroupTopologyNextHops({
        activeSessionIds: new Set(readGroupMemberSessionIds(group)),
        nextHopsBySessionId,
        maxDegree: degreeLimit
    }).valid;
}
