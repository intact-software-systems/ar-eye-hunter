import type { OverlayInfo } from '@shared/api/api-config.ts';

import { arePlainJsonValuesEqual } from './compare-plain-json.ts';
import { computeRecordedLayoutTransitions } from './compute-recorded-layout-transitions.ts';
import { isRoomLayoutOverlay } from './is-accepted-room-layout-overlay.ts';
import type { OverlayLayoutTransition } from './overlay-layout-transition.ts';
import { compareOverlayLayoutIdentity, toOverlayLayoutIdentity } from './to-overlay-layout-identity.ts';

export interface AcceptedLayoutChange {
    /** The layout in the accepted slot, which `taker` replaces. */
    readonly held: OverlayInfo | undefined;
    /** The replaced layouts recorded while `held` was accepted, newest first. */
    readonly recorded: readonly OverlayLayoutTransition[];
    readonly taker: OverlayInfo;
    readonly nowEpochMs: number;
}

/**
 * The history after `taker` takes the accepted slot, or `null` when it clears. A live layout of the room that takes the
 * place of another one records it replaced, unless it is the held one stated again; an older one than the held layout
 * never does.
 */
export function computeAcceptedLayoutTransitions(
    { held, recorded, taker, nowEpochMs }: AcceptedLayoutChange
): readonly OverlayLayoutTransition[] | null {
    if (!isRoomLayoutOverlay(taker, taker.groupRef) || !isRoomLayoutOverlay(held, taker.groupRef)) {
        return null;
    }
    const identity = toOverlayLayoutIdentity(taker);
    const order = compareOverlayLayoutIdentity(identity, toOverlayLayoutIdentity(held));
    if (order !== 'dominates' && order !== 'incomparable') {
        return null;
    }
    const transitions = computeRecordedLayoutTransitions(recorded, {
        replaced: held,
        replacedBy: identity,
        replacedAtEpochMs: nowEpochMs
    });
    return omitRestatedLayout(transitions, taker);
}

/**
 * The server states a layout again under a newer stamp when only the room's revision moved. No edge was replaced, so
 * the layout really replaced before it stays the newest one, for what is left of its own overlap (D1369).
 */
function omitRestatedLayout(
    transitions: readonly OverlayLayoutTransition[],
    taker: OverlayInfo
): readonly OverlayLayoutTransition[] {
    const [newest, replacedBefore, ...older] = transitions;
    if (newest === undefined || !isRestatedLayout(newest.replaced, taker)) {
        return transitions;
    }
    return replacedBefore === undefined ? [] : [{ ...replacedBefore, replacedBy: newest.replacedBy }, ...older];
}

/** The number alone is not enough: a room planned anew counts from one again, with other edges. */
function isRestatedLayout(held: OverlayInfo, taker: OverlayInfo): boolean {
    return held.overlayVersion === taker.overlayVersion &&
        held.nextHopsBySessionId !== undefined && taker.nextHopsBySessionId !== undefined &&
        arePlainJsonValuesEqual(held.nextHopsBySessionId, taker.nextHopsBySessionId);
}
