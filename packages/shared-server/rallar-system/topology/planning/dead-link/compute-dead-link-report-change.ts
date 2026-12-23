import { compareRtcTopologyIdentifiers } from '../../persistence/rtc-topology-identifiers.ts';
import type { RtcDeadLinkReport } from './rtc-dead-link-report.ts';

export interface ComputeDeadLinkReportChangeInput {
    /** The reports that the stored layout was planned with. */
    readonly planned: readonly RtcDeadLinkReport[];
    /** The reports that count now. */
    readonly current: readonly RtcDeadLinkReport[];
    /** The players that a plan now has in its layout. */
    readonly layoutSessionIds: readonly string[];
}

export interface DeadLinkReportChange {
    /** Whether a report counts that the stored layout was not planned with. */
    readonly started: boolean;
    /** Whether a report that the stored layout was planned with no longer counts, about a player still in the layout. */
    readonly ended: boolean;
    /** The players still in the layout about whom no report counts any more: they pass messages on again. */
    readonly endedSessionIds: readonly string[];
}

export function computeDeadLinkReportChange(
    { planned, current, layoutSessionIds }: ComputeDeadLinkReportChangeInput
): DeadLinkReportChange {
    const reportedNow = new Set(current.map((report) => report.reportedSessionId));
    const ended = planned.filter((report) =>
        layoutSessionIds.includes(report.reportedSessionId) && !hasReport(current, report)
    );
    const endedSessionIds = new Set(
        ended.map((report) => report.reportedSessionId).filter((sessionId) => !reportedNow.has(sessionId))
    );
    return {
        started: current.some((report) => !hasReport(planned, report)),
        ended: ended.length > 0,
        endedSessionIds: [...endedSessionIds].sort(compareRtcTopologyIdentifiers)
    };
}

function hasReport(reports: readonly RtcDeadLinkReport[], report: RtcDeadLinkReport): boolean {
    return reports.some((known) => isSameReport(known, report));
}

function isSameReport(left: RtcDeadLinkReport, right: RtcDeadLinkReport): boolean {
    return left.reporterSessionId === right.reporterSessionId &&
        left.reporterPrincipalId === right.reporterPrincipalId &&
        left.reportedSessionId === right.reportedSessionId &&
        left.acceptedAtEpochMs === right.acceptedAtEpochMs;
}
