import type {
    EffectiveGroupTopologyConfig,
    GroupTopologyKindFallback
} from '@shared/api/graph-topology-management-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { isStarWithinDegreeLimit } from '../planning/topology-kind-hysteresis.ts';

/** Why the layout is not the star its room's configuration asks for; null when there is nothing to explain. */
export function resolveTopologyKindFallback(
    snapshot: RallarOverlayTopologySnapshot,
    config: EffectiveGroupTopologyConfig
): GroupTopologyKindFallback | null {
    if (config.topologyKind === 'tree' || config.topologyKind === 'mesh' || snapshot.topology === 'star') {
        return null;
    }
    const activeSize = snapshot.activeSessionIds.length;
    const wantsStar = config.topologyKind === 'star' || activeSize < config.treeMinSize;
    return snapshot.state === 'active' && wantsStar && !isStarWithinDegreeLimit(activeSize, config.degreeLimit)
        ? { reason: 'star-exceeds-degree-limit', plannedKind: snapshot.topology }
        : null;
}
