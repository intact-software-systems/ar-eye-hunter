import type { RallarRtcTopologyKind } from '@shared/api/overlay-topology.ts';
import type {
    HeldTopologyReshapeReason,
    TopologyReshapePermission
} from '@shared/api/topology-plan/topology-reshape-gate.ts';

import { isStarWithinDegreeLimit } from '../topology-kind-hysteresis.ts';

export interface ResolveHeldTopologyKindInput {
    readonly reshape: TopologyReshapePermission;
    /** The kind of the active previous layout; absent when there is none to keep. */
    readonly previousKind: RallarRtcTopologyKind | undefined;
    /** The kind the planner selects for the room without the reshape gate. */
    readonly selectedKind: RallarRtcTopologyKind;
    /** The selected kind is the one the room's configuration names, which no gate overrides. */
    readonly explicitKind: boolean;
    readonly activeSize: number;
    readonly degreeLimit: number;
}

export interface HeldTopologyKind {
    readonly topology: RallarRtcTopologyKind;
    readonly heldReshapeReasons: readonly HeldTopologyReshapeReason[];
}

export function resolveHeldTopologyKind(input: ResolveHeldTopologyKindInput): HeldTopologyKind {
    const { previousKind, selectedKind } = input;
    if (
        input.reshape.reshape !== 'held' || previousKind === undefined || previousKind === selectedKind ||
        input.explicitKind || (previousKind === 'star' && !isStarWithinDegreeLimit(input.activeSize, input.degreeLimit))
    ) {
        return { topology: selectedKind, heldReshapeReasons: [] };
    }
    return { topology: previousKind, heldReshapeReasons: ['kind-change'] };
}
