import type { OverlayInfo } from '@shared/api/api-config.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RepositoryManager } from '@shared/cache/RepositoryManager.ts';

import { computeRecordedLayoutTransitions } from './compute-recorded-layout-transitions.ts';
import { isRoomLayoutOverlay } from './is-accepted-room-layout-overlay.ts';
import type { OverlayLayoutTransition } from './overlay-layout-transition.ts';
import { compareOverlayLayoutIdentity, toOverlayLayoutIdentity } from './to-overlay-layout-identity.ts';

export interface AcceptedLayoutChange {
    readonly overlayId: string;
    readonly held: OverlayInfo | undefined;
    /** The replaced layouts recorded while `held` was accepted, newest first. */
    readonly recorded: readonly OverlayLayoutTransition[];
    readonly taker: AcceptedLayoutTaker | null;
    readonly nowEpochMs: number;
    readonly manager?: RepositoryManager;
}

export interface AcceptedLayoutTaker {
    readonly roomRef: GroupRef;
    readonly identity: GroupLayoutIdentity;
}

/**
 * The history after the accepted slot changes, or `null` when it clears. A live layout of the room that dominates the
 * held one records its replacement. When a group snapshot removed the held layout before its replacer arrived, the slot is
 * empty and the newest entry names that replacer: the replacer, or a newer layout of the room, takes that entry over.
 */
export function computeAcceptedLayoutTransitions(
    change: AcceptedLayoutChange
): readonly OverlayLayoutTransition[] | null {
    const { held, recorded, taker } = change;
    if (taker === null) {
        return null;
    }
    if (held === undefined) {
        return computeEmptySlotTransitions(recorded, taker);
    }
    if (
        !isRoomLayoutOverlay(held, taker.roomRef) ||
        compareOverlayLayoutIdentity(taker.identity, toOverlayLayoutIdentity(held)) !== 'dominates'
    ) {
        return null;
    }
    return computeRecordedLayoutTransitions(recorded, {
        replaced: held,
        replacedBy: taker.identity,
        replacedAtEpochMs: change.nowEpochMs
    });
}

/**
 * The layout really replaced stays recorded, from the instant it was replaced, whichever newer layout ends up in its
 * place: only the replacer it names moves on. An older layout, an incomparable one, or one of another room clears.
 */
function computeEmptySlotTransitions(
    recorded: readonly OverlayLayoutTransition[],
    taker: AcceptedLayoutTaker
): readonly OverlayLayoutTransition[] | null {
    const [newest, ...older] = recorded;
    if (newest === undefined || !isRoomLayoutOverlay(newest.replaced, taker.roomRef)) {
        return null;
    }
    const order = compareOverlayLayoutIdentity(taker.identity, newest.replacedBy);
    return order === 'equal' || order === 'dominates'
        ? [{ ...newest, replacedBy: taker.identity }, ...older]
        : null;
}
