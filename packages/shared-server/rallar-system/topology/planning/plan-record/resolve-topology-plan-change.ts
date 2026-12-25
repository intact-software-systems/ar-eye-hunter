import { isEmptyTopologyLayoutDelta } from '@shared/api/topology-plan/is-empty-topology-layout-delta.ts';
import type { TopologyLayoutDelta } from '@shared/api/topology-plan/rtc-topology-plan-record.ts';
import type { TopologyPlanChange } from '@shared/api/topology-plan/topology-plan-change.ts';

import type { RtcTopologyPlanDerivation } from './rtc-topology-plan-derivation.ts';

export interface ResolveTopologyPlanChangeInput {
    readonly derivation: RtcTopologyPlanDerivation;
    readonly delta: TopologyLayoutDelta;
    /** Whether reports of dead links started the change: a tree takes the role of passing on from a player, a mesh gets a link. */
    readonly deadLinkStarted: boolean;
}

/** Null when the plan changes no member and no edge: whatever its derivation, it is no topology work. */
export function resolveTopologyPlanChange(
    { derivation, delta, deadLinkStarted }: ResolveTopologyPlanChangeInput
): TopologyPlanChange | null {
    if (isEmptyTopologyLayoutDelta(delta)) {
        return null;
    }
    switch (derivation.method) {
        case 'rebuilt':
            return { kind: 'reshape', reason: derivation.reason };
        case 'established':
            return { kind: 'attach' };
        case 'incremental':
            return delta.leftSessionCount > 0 || deadLinkStarted ? { kind: 'repair' } : { kind: 'attach' };
    }
}
