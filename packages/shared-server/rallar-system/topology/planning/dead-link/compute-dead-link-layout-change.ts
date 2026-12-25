import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { computeMeshParts } from './join-mesh-parts.ts';
import type { RtcDeadLinkReport, RtcDeadLinkReportInForce } from './rtc-dead-link-report.ts';

export interface ComputeDeadLinkLayoutChangeInput {
    /** Null when no active layout is replaced. */
    readonly replaced: RallarOverlayTopologySnapshot | null;
    readonly planned: RallarOverlayTopologySnapshot;
    /** The reports that the planned layout follows, as its planning authority holds them. */
    readonly deadLinkReports: readonly RtcDeadLinkReportInForce[];
    readonly deadLinkEndSessionIds: readonly string[];
}

/** What a new layout changed for dead-link reports, read from the two layouts: no row says what a layout was planned with. */
export interface DeadLinkLayoutChange {
    /**
     * Whether the new layout follows a report that the replaced one did not follow, for a player no report ended for; for
     * two meshes, whether the new one joins parts that the reports show the old one had fallen into.
     */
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
        started: joinsMeshParts(replaced, planned, deadLinkReports) ||
            deadLinkReports.some((report) =>
                !report.ended &&
                nextHopsBySessionId[report.reportedSessionId] !== undefined &&
                !endedSessionIds.includes(report.reportedSessionId) &&
                !followsReport(replaced, report) && followsReport(planned, report)
            ),
        ended: endedSessionIds.length > 0
    };
}

function joinsMeshParts(
    replaced: RallarOverlayTopologySnapshot,
    planned: RallarOverlayTopologySnapshot,
    deadLinkReports: readonly RtcDeadLinkReportInForce[]
): boolean {
    if (replaced.topology !== 'mesh' || planned.topology !== 'mesh') {
        return false;
    }
    const countParts = (layout: RallarOverlayTopologySnapshot): number =>
        computeMeshParts(layout.nextHopsBySessionId, deadLinkReports).length;
    return countParts(planned) < countParts(replaced);
}

/** A tree in which the reported player has one link, and not to the reporter. */
function followsReport(layout: RallarOverlayTopologySnapshot, report: RtcDeadLinkReport): boolean {
    const nextHops = layout.nextHopsBySessionId[report.reportedSessionId] ?? [];
    return layout.topology === 'tree' && nextHops.length === 1 && nextHops[0] !== report.reporterSessionId;
}
