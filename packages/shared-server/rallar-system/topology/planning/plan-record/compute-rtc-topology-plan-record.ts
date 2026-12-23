import { toGroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import {
    TOPOLOGY_REPLAN_CAUSES,
    type RtcTopologyPlanRecord,
    type TopologyLayoutDelta,
    type TopologyReplanCause
} from '@shared/api/topology-plan/rtc-topology-plan-record.ts';
import type { HeldTopologyReshapeReason } from '@shared/api/topology-plan/topology-reshape-gate.ts';

import {
    computeDeadLinkLayoutChange,
    type DeadLinkLayoutChange
} from '../dead-link/compute-dead-link-layout-change.ts';
import type { GroupTopologyPlanningAuthority } from '../group-topology-planning-authority.ts';
import { computeLongestHopPath } from './compute-longest-hop-path.ts';
import { computeTopologyLayoutDelta } from './compute-topology-layout-delta.ts';
import { resolveTopologyPlanChange } from './resolve-topology-plan-change.ts';
import type { RtcTopologyPlanDerivation } from './rtc-topology-plan-derivation.ts';

export interface ComputeRtcTopologyPlanRecordInput {
    readonly stored: RallarOverlayTopologySnapshot | null;
    readonly planned: RallarOverlayTopologySnapshot;
    readonly rttRefresh: boolean;
    readonly changeGated: boolean;
    readonly derivation: RtcTopologyPlanDerivation;
    readonly heldReshapeReasons: readonly HeldTopologyReshapeReason[];
    readonly authority: Pick<
        GroupTopologyPlanningAuthority,
        'deadLinkReports' | 'deadLinkEndSessionIds' | 'nowEpochMs'
    >;
}

interface ResolveTopologyReplanCausesInput {
    readonly delta: TopologyLayoutDelta;
    readonly replaced: RallarOverlayTopologySnapshot | null;
    readonly planned: RallarOverlayTopologySnapshot;
    readonly rttRefresh: boolean;
    readonly changeGated: boolean;
    readonly derivation: RtcTopologyPlanDerivation;
    readonly deadLinks: DeadLinkLayoutChange;
}

export function computeRtcTopologyPlanRecord(input: ComputeRtcTopologyPlanRecordInput): RtcTopologyPlanRecord {
    const { stored, planned, authority } = input;
    const { deadLinkReports, deadLinkEndSessionIds, nowEpochMs } = authority;
    const replaced = stored?.state === 'active' ? stored : null;
    const delta = computeTopologyLayoutDelta(replaced, planned);
    const deadLinks = computeDeadLinkLayoutChange({ replaced, planned, deadLinkReports, deadLinkEndSessionIds });
    return {
        plannedAtEpochMs: nowEpochMs,
        replaced: replaced === null ? null : {
            layout: toGroupLayoutIdentity(replaced),
            ageMs: Math.max(0, nowEpochMs - replaced.updatedAtEpochMs)
        },
        causes: resolveTopologyReplanCauses({
            delta,
            replaced,
            planned,
            rttRefresh: input.rttRefresh,
            changeGated: input.changeGated,
            derivation: input.derivation,
            deadLinks
        }),
        delta,
        longestPathHops: computeLongestHopPath(planned),
        change: resolveTopologyPlanChange({
            derivation: input.derivation,
            delta,
            deadLinkStarted: deadLinks.started
        }),
        heldReshapeReasons: input.heldReshapeReasons
    };
}

function resolveTopologyReplanCauses(input: ResolveTopologyReplanCausesInput): readonly TopologyReplanCause[] {
    const { delta, replaced, planned, derivation } = input;
    const configChanged = replaced !== null &&
        (replaced.degreeLimit !== planned.degreeLimit || replaced.name !== planned.name);
    const present: Readonly<Record<TopologyReplanCause, boolean>> = {
        join: delta.joinedSessionCount > 0,
        leave: delta.leftSessionCount > 0,
        'leader-change': derivation.method === 'rebuilt' && derivation.reason === 'leader-rooting',
        config: (!input.rttRefresh && !input.changeGated) || configChanged,
        rtt: input.rttRefresh,
        'dead-link': input.deadLinks.started,
        'dead-link-end': input.deadLinks.ended
    };
    return TOPOLOGY_REPLAN_CAUSES.filter((cause) => present[cause]);
}
