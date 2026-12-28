import type { OverlayInfo } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import {
    compareOverlayLayoutIdentity,
    isOverlayIdentity,
    toOverlayLayoutIdentity
} from './to-overlay-layout-identity.ts';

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

/**
 * Whether the planned layout still counts beside the accepted slot: it dominates the accepted layout, or the slot holds
 * no live layout of its room. A planned layout the accepted one has reached or passed, or one incomparable with it,
 * stops counting at once rather than when the planned slot is next replaced or removed.
 */
export function isPlannedLayoutAheadOfAccepted(planned: OverlayInfo, accepted: OverlayInfo | undefined): boolean {
    return !isRoomLayoutOverlay(accepted, planned.groupRef) ||
        compareOverlayLayoutIdentity(toOverlayLayoutIdentity(planned), toOverlayLayoutIdentity(accepted)) ===
            'dominates';
}

/** A room with the layout its newest state names accepted. */
export type RoomNamingLayout = GroupRef & Readonly<{ acceptedLayoutIdentity: GroupLayoutIdentity | null; }>;

/** The accepted slot counts only while it holds the exact layout the room names as accepted. */
export function isAcceptedRoomLayoutOverlay(
    overlay: OverlayInfo | undefined,
    room: RoomNamingLayout
): overlay is OverlayInfo {
    return (
        isRoomLayoutOverlay(overlay, room) &&
        room.acceptedLayoutIdentity !== null &&
        isOverlayIdentity(overlay, room.acceptedLayoutIdentity)
    );
}

/**
 * The live layout a session holds while its room names another one that has not arrived. The session keeps it until that
 * one takes its place (D1439): the news that a new layout exists carries no route. A layout the room names removed, or
 * one older than the held layout, ends it, as a room that names none does.
 */
export function isHeldUntilNamedLayoutArrives(
    overlay: OverlayInfo | undefined,
    room: RoomNamingLayout
): overlay is OverlayInfo {
    const named = room.acceptedLayoutIdentity;
    if (!isRoomLayoutOverlay(overlay, room) || named?.state !== 'active') {
        return false;
    }
    const order = compareOverlayLayoutIdentity(named, toOverlayLayoutIdentity(overlay));
    return order === 'dominates' || order === 'incomparable';
}

/**
 * The layout a session routes the room's frames over: the exact layout the room names accepted, or the one the session
 * holds until that one arrives. A layout planned without a leaving session never reaches it, so a relay keeps relaying
 * over the layout it holds until it leaves.
 */
export function isRoutedRoomLayoutOverlay(
    overlay: OverlayInfo | undefined,
    room: RoomNamingLayout
): overlay is OverlayInfo {
    return isAcceptedRoomLayoutOverlay(overlay, room) || isHeldUntilNamedLayoutArrives(overlay, room);
}
