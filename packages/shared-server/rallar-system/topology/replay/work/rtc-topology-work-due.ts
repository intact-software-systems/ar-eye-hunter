import type { StoredTopologyReshapeGate } from '@shared-server/rallar-system/topology/persistence/stored-topology-reshape-gate.ts';
import type { GroupTopologyPlanningAuthority } from '@shared-server/rallar-system/topology/planning/group-topology-planning-authority.ts';

import type { RtcTopologyReshapeDueWork } from '../../mutation/rtc-topology-outbox-entry.ts';
import type { TopologyReshapeDue } from '../../planning/reshape-gate/resolve-topology-reshape-due.ts';
import {
    resolveStagedTopologyReshapeDue,
    type TopologyReshapeGateStage
} from '../../planning/reshape-gate/topology-reshape-gate-stage.ts';
import type { PersistedRtcTopologyWork } from './rtc-topology-work-codec.ts';

export interface RtcTopologyWorkDueRead {
    readonly authority: GroupTopologyPlanningAuthority;
    readonly reshapeGate: StoredTopologyReshapeGate | null;
}

/** How long a delayed row still waits by the clock the room is planned with; null for a row that is due. */
export function resolveRtcTopologyWorkRetryAfterMs(
    read: RtcTopologyWorkDueRead,
    work: PersistedRtcTopologyWork
): number | null {
    if (work.kind === 'dead-link-report') {
        const waitMs = (work.notBeforeEpochMs ?? 0) - read.authority.nowEpochMs;
        return waitMs > 0 ? waitMs : null;
    }
    if (work.kind !== 'reshape-due') {
        return null;
    }
    const due = resolveReshapeDueWork(read, work);
    return due.decision === 'not-due' ? due.retryAfterMs : null;
}

/** What a reshape-due row finds when it runs. */
export function resolveReshapeDueWork(
    read: RtcTopologyWorkDueRead,
    work: RtcTopologyReshapeDueWork
): TopologyReshapeDue {
    return resolveStagedTopologyReshapeDue(toWorkReshapeGateStage(read), work.periodStartedAtEpochMs);
}

export function toWorkReshapeGateStage({ authority, reshapeGate }: RtcTopologyWorkDueRead): TopologyReshapeGateStage {
    return {
        lifecycleState: authority.group.group.lifecycleState,
        state: reshapeGate?.state ?? null,
        bounds: authority.reshapeBounds,
        nowEpochMs: authority.nowEpochMs
    };
}
