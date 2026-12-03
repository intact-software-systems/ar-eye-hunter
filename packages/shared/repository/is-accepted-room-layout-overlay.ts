import type { OverlayInfo } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { isGroupSessionDraining } from '@shared/api/group-client-views.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { isOverlayIdentity } from './to-overlay-layout-identity.ts';

/**
 * A slot holds whatever the classifier last wrote under the overlay id; only a
 * live server publication for this room is a layout the room dials.
 */
export function isRoomLayoutOverlay(
    overlay: OverlayInfo | undefined,
    roomRef: GroupRef
): overlay is OverlayInfo {
    return (
        overlay !== undefined &&
        overlay.provenance === 'server' &&
        overlay.state === 'active' &&
        isSameGroupRef(overlay.groupRef, roomRef)
    );
}

/** The accepted slot counts only while it holds the exact layout the room names as accepted. */
export function isAcceptedRoomLayoutOverlay(
    overlay: OverlayInfo | undefined,
    room: GroupRef & Readonly<{ acceptedLayoutIdentity: GroupLayoutIdentity | null; }>
): overlay is OverlayInfo {
    return (
        isRoomLayoutOverlay(overlay, room) &&
        room.acceptedLayoutIdentity !== null &&
        isOverlayIdentity(overlay, room.acceptedLayoutIdentity)
    );
}

/**
 * The layout a session routes the room's frames over: the exact layout the room names accepted, or, while the session's
 * own presence drains, the room layout it still holds. The layout planned without a draining session reaches only the
 * sessions it names, so the relay keeps relaying over the layout it holds until it leaves.
 */
export function isRoutedRoomLayoutOverlay(
    overlay: OverlayInfo | undefined,
    room: GroupSnapshot,
    selfPeerId: string
): overlay is OverlayInfo {
    return isAcceptedRoomLayoutOverlay(overlay, room.group) ||
        (isRoomLayoutOverlay(overlay, room.group) && isGroupSessionDraining(room, selfPeerId));
}
