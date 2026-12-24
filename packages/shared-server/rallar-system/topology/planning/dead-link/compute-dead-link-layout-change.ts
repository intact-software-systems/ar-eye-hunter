import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import type { RtcDeadLinkReport } from './rtc-dead-link-report.ts';

export interface ComputeDeadLinkLayoutChangeInput {
    /** Null when no active layout is replaced. */
    readonly replaced: RallarOverlayTopologySnapshot | null;
    readonly planned: RallarOverlayTopologySnapshot;
    /** The reports that count for the planned layout. */
    readonly deadLinkReports: readonly RtcDeadLinkReport[];
    readonly deadLinkEndSessionIds: readonly string[];
}

/** What a new layout changed for dead-link reports, read from the two layouts: no row says what a layout was planned with. */
export interface DeadLinkLayoutChange {
    /** Whether the new layout follows a report that the replaced one did not follow, for a player no report ended for. */
    readonly started: boolean;
    /** Whether a player that could have had one link for a report which has ended was given other links. */
    readonly ended: boolean;
}

export function computeDeadLinkLayoutChange(
    { replaced, planned, deadLinkReports, deadLinkEndSessionIds }: ComputeDeadLinkLayoutChangeInput
): DeadLinkLayoutChange {
    if (replaced === null) {
        return { started: false, ended: false };
    }
    const { nextHopsBySessionId, topology } = replaced;
    const endedSessionIds = deadLinkEndSessionIds.filter((sessionId) =>
        topology === 'tree' &&
        nextHopsBySessionId[sessionId]?.length === 1 &&
        planned.nextHopsBySessionId[sessionId]?.toSorted().join() !== nextHopsBySessionId[sessionId].join()
    );
    return {
        started: deadLinkReports.some((report) =>
            nextHopsBySessionId[report.reportedSessionId] !== undefined &&
            !endedSessionIds.includes(report.reportedSessionId) &&
            !followsReport(replaced, report) && followsReport(planned, report)
        ),
        ended: endedSessionIds.length > 0
    };
}

/** A tree in which the reported player has one link, and not to the reporter. No other kind follows a report. */
function followsReport(layout: RallarOverlayTopologySnapshot, report: RtcDeadLinkReport): boolean {
    const nextHops = layout.nextHopsBySessionId[report.reportedSessionId] ?? [];
    return layout.topology === 'tree' && nextHops.length === 1 && nextHops[0] !== report.reporterSessionId;
}
