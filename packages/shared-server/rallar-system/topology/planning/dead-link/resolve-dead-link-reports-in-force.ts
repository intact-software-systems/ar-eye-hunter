import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { toTopologyPlanningGroup } from '../canonical-topology-planning-input.ts';
import { holdsLayoutAgainstAutomaticWork, type GroupTopologyReplanningRead } from '../resolve-topology-plan-action.ts';
import type { RtcDeadLinkReport } from './rtc-dead-link-report.ts';

/** A report as its room's rows hold it. */
export interface TimedRtcDeadLinkReport extends RtcDeadLinkReport {
    readonly endsAtEpochMs: number;
}

export interface ResolveDeadLinkReportsInForceInput {
    readonly reports: readonly TimedRtcDeadLinkReport[];
    readonly group: GroupSnapshot;
    readonly replanning: GroupTopologyReplanningRead;
    readonly nowEpochMs: number;
}

/**
 * The reports that a plan at `nowEpochMs` follows: those that have not ended and whose two players are in the layout.
 * A room whose layout moves only on command, or stands still in its stage, follows none.
 */
export function resolveDeadLinkReportsInForce(
    { reports, group, replanning, nowEpochMs }: ResolveDeadLinkReportsInForceInput
): readonly RtcDeadLinkReport[] {
    if (holdsLayoutAgainstAutomaticWork(group.group.lifecycleState, replanning)) {
        return [];
    }
    const playerIds = new Set(toTopologyPlanningGroup(group).activeSessions.map((session) => session.sessionId));
    return reports
        .filter((report) =>
            report.endsAtEpochMs > nowEpochMs &&
            playerIds.has(report.reporterSessionId) &&
            playerIds.has(report.reportedSessionId)
        )
        .map(({ reporterSessionId, reporterPrincipalId, reportedSessionId, acceptedAtEpochMs }) => ({
            reporterSessionId,
            reporterPrincipalId,
            reportedSessionId,
            acceptedAtEpochMs
        }));
}
