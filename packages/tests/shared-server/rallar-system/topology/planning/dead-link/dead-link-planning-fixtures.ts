import { resolveGroupTopologyConfig } from '@shared-server/rallar-system/topology/config/group-topology-config.ts';
import {
    computeGroupTopologyFromAuthority,
    validateComputedTopologySnapshot
} from '@shared-server/rallar-system/topology/planning/compute-group-topology-from-authority.ts';
import type { RtcDeadLinkReportInForce } from '@shared-server/rallar-system/topology/planning/dead-link/rtc-dead-link-report.ts';
import type { GroupTopologyPlanningAuthority } from '@shared-server/rallar-system/topology/planning/group-topology-planning-authority.ts';
import { toTopologyReshapeBounds } from '@shared-server/rallar-system/topology/planning/reshape-gate/to-topology-reshape-bounds.ts';
import type { RtcTopologyPlanningIntent } from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import { requirePlannedTopology } from '@shared-test/shared-server/require-planned-topology.ts';
import type { RttMeasurementInfo } from '@shared/api/api-config.ts';
import type { GroupTopologyConfigPatch } from '@shared/api/graph-topology-management-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import type { TopologyReshapePermission } from '@shared/api/topology-plan/topology-reshape-gate.ts';

import { createRtcTopologyGroupSnapshot, createRtcTopologyMemberIds } from '../../rtc-topology-test-fixtures.ts';

const NOW_EPOCH_MS = 2_000;

export interface DeadLinkFixturePlanInput {
    readonly group: GroupSnapshot;
    readonly reports: readonly RtcDeadLinkReportInForce[];
    /** Players about whom a report has ended that the previous layout may have been planned with. */
    readonly returning?: readonly string[];
    readonly previous: RallarOverlayTopologySnapshot | undefined;
    readonly config?: GroupTopologyConfigPatch;
    readonly intent?: RtcTopologyPlanningIntent;
    readonly reshape?: TopologyReshapePermission;
    readonly rttMeasurements?: readonly RttMeasurementInfo[];
}

/** Plans the room through the planning authority, as every automatic topology work does. */
export function computeDeadLinkFixturePlan(input: DeadLinkFixturePlanInput) {
    const authority: GroupTopologyPlanningAuthority = {
        group: input.group,
        config: resolveGroupTopologyConfig({ requestOptions: input.config ?? {} }),
        kindHysteresisWidths: { meshExitWidth: 4, treeExitWidth: 0 },
        rttReportingDegreeLimit: input.config?.degreeLimit ?? 5,
        rttMeasurements: input.rttMeasurements ?? [],
        deadLinkReports: input.reports,
        deadLinkEndSessionIds: input.returning ?? [],
        rttReplanMinimumLayoutAgeMs: 15_000,
        replanning: 'auto',
        reshapeBounds: toTopologyReshapeBounds({ status: 'absent' }),
        nowEpochMs: NOW_EPOCH_MS
    };
    return requirePlannedTopology(computeGroupTopologyFromAuthority(authority, input.previous, {
        intent: input.intent ?? 'membership-delta',
        origin: 'automatic',
        reshape: input.reshape ?? { reshape: 'allowed', wantedReasons: [] }
    }));
}

export function createDeadLinkFixtureRoom(memberCount: number): GroupSnapshot {
    return createRtcTopologyGroupSnapshot('dead-link-group', createRtcTopologyMemberIds(memberCount));
}

/** The same room with one more tab of a user already in it. */
export function toRoomWithSharedPrincipal(
    group: GroupSnapshot,
    sessionId: string,
    principalId: string
): GroupSnapshot {
    return {
        ...group,
        activeSessions: group.activeSessions.map((session) => session.sessionId === sessionId ? { ...session, principalId } : session)
    };
}

/** An unanswered report whose reporter is a user of the same name; the accepting order is the given time. */
export function createDeadLinkFixtureReport(
    reporterSessionId: string,
    reportedSessionId: string,
    acceptedAtEpochMs = 1_000
): RtcDeadLinkReportInForce {
    return { reporterSessionId, reporterPrincipalId: reporterSessionId, reportedSessionId, acceptedAtEpochMs, answered: false, ended: false };
}

export function readNextHops(snapshot: RallarOverlayTopologySnapshot, sessionId: string): readonly string[] {
    return snapshot.nextHopsBySessionId[sessionId] ?? [];
}

/** What makes a layout wrong for the room: an invalid plan, or a live session it does not name. */
export function readLayoutFaults(snapshot: RallarOverlayTopologySnapshot, group: GroupSnapshot): readonly string[] {
    const missing = group.activeSessions
        .map((session) => session.sessionId)
        .filter((sessionId) => !snapshot.activeSessionIds.includes(sessionId) || readNextHops(snapshot, sessionId).length === 0)
        .map((sessionId) => `${sessionId} is left out`);
    return [...validateComputedTopologySnapshot(snapshot).map((issue) => issue.message), ...missing];
}
