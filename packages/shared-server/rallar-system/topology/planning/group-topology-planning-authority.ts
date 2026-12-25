import type { RttMeasurementInfo } from '@shared/api/api-config.ts';
import type { GroupTopologyConfigPatch, GroupTopologyConfigView } from '@shared/api/graph-topology-management-types.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { BackoffGateBounds } from '@shared/resilience/backoff-gate.ts';

import type { RtcTopologyKindHysteresisWidths } from '../runtime/rallar-rtc-topology-service.ts';
import type { RtcDeadLinkReportInForce } from './dead-link/rtc-dead-link-report.ts';
import type { GroupTopologyReplanningRead } from './resolve-topology-plan-action.ts';

export interface ReadGroupTopologyPlanningAuthorityInput {
    readonly groupRef: GroupRef;
    readonly requestOptions?: GroupTopologyConfigPatch;
    /** A snapshot the caller already holds; the current stored one replaces it unless the store lags it. */
    readonly knownGroup?: GroupSnapshot;
    /**
     * When the stored layout was last changed, by the clock of the server that planned it. A plan passes it, so that a
     * report which ended for that layout has ended for the next one too; absent where nothing follows from the reports.
     */
    readonly layoutUpdatedAtEpochMs?: number;
}

export interface GroupTopologyPlanningAuthority {
    readonly group: GroupSnapshot;
    readonly config: GroupTopologyConfigView;
    readonly kindHysteresisWidths: RtcTopologyKindHysteresisWidths;
    readonly rttReportingDegreeLimit: number;
    readonly rttMeasurements: readonly RttMeasurementInfo[];
    /**
     * The reports that count at `nowEpochMs`, or at the stored layout's own time when that is later, and those that ended
     * a moment before, marked; in any order.
     */
    readonly deadLinkReports: readonly RtcDeadLinkReportInForce[];
    /** The players about whom a report has ended that the stored layout may have been planned with. */
    readonly deadLinkEndSessionIds: readonly string[];
    /** How long a stored layout stands before a replan caused only by RTT measurements may replace it. */
    readonly rttReplanMinimumLayoutAgeMs: number;
    /**
     * The replanning mode the planning gate consults. Read from the stored
     * policy only for stages whose disposition follows it; every other
     * stage carries the default preset's mode, which its row never reads.
     */
    readonly replanning: GroupTopologyReplanningRead;
    /** The reshape gate's bounds, from the same policy read as `replanning` and with the same default. */
    readonly reshapeBounds: BackoffGateBounds;
    readonly nowEpochMs: number;
}
