import { compareRtcTopologyIdentifiers } from '../../persistence/rtc-topology-identifiers.ts';
import type { RtcDeadLinkReport } from './rtc-dead-link-report.ts';

export interface ComputeDeadLinkReportChangeInput {
    /** The reports that the stored layout was planned with. */
    readonly planned: readonly RtcDeadLinkReport[];
    /** The reports that count now. */
    readonly current: readonly RtcDeadLinkReport[];
    readonly activeSessionIds: readonly string[];
}

export interface DeadLinkReportChange {
    /** Whether a report counts that the stored layout was not planned with. */
    readonly started: boolean;
    /** The players still in the room about whom no report counts any more: they pass messages on again. */
    readonly endedSessionIds: readonly string[];
}

export function computeDeadLinkReportChange(
    { planned, current, activeSessionIds }: ComputeDeadLinkReportChangeInput
): DeadLinkReportChange {
    const reportedNow = new Set(current.map((report) => report.reportedSessionId));
    const endedSessionIds = new Set(
        planned.map((report) => report.reportedSessionId)
            .filter((sessionId) => !reportedNow.has(sessionId) && activeSessionIds.includes(sessionId))
    );
    return {
        started: current.some((report) => !planned.some((known) => isSameReport(known, report))),
        endedSessionIds: [...endedSessionIds].sort(compareRtcTopologyIdentifiers)
    };
}

function isSameReport(left: RtcDeadLinkReport, right: RtcDeadLinkReport): boolean {
    return left.reporterSessionId === right.reporterSessionId &&
        left.reporterPrincipalId === right.reporterPrincipalId &&
        left.reportedSessionId === right.reportedSessionId &&
        left.acceptedAtEpochMs === right.acceptedAtEpochMs;
}
