import type { OverlayInfo } from '@shared/api/api-config.ts';
import {
    isSameGroupLayoutIdentity,
    type GroupLayoutIdentity
} from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { isRoomLayoutOverlay } from './is-accepted-room-layout-overlay.ts';

export interface OverlayLayoutTransition {
    readonly replaced: OverlayInfo;
    readonly replacedBy: GroupLayoutIdentity;
    readonly replacedAtEpochMs: number;
    /** Until when a page of the room asked for this route, as the one after it does not work there yet; absent, none did. */
    readonly neededUntilEpochMs?: number;
}

export function isLayoutTransitionReplacedBy(
    transition: OverlayLayoutTransition,
    roomRef: GroupRef,
    identity: GroupLayoutIdentity
): boolean {
    return isRoomLayoutOverlay(transition.replaced, roomRef) &&
        isSameGroupLayoutIdentity(transition.replacedBy, identity);
}

export function isLayoutTransitionInsideWindow(
    transition: OverlayLayoutTransition,
    nowMs: number,
    windowMs: number
): boolean {
    const elapsedMs = nowMs - transition.replacedAtEpochMs;
    return elapsedMs >= 0 && elapsedMs < windowMs;
}

/**
 * Whether a session still forwards over the replaced layout: for `forwardingMs` from its replacement, and longer while a
 * page of the room needs it (D1439).
 */
export function isReplacedLayoutServed(
    transition: OverlayLayoutTransition,
    nowMs: number,
    forwardingMs: number
): boolean {
    return isLayoutTransitionInsideWindow(transition, nowMs, forwardingMs) || isReplacedLayoutNeeded(transition, nowMs);
}

export function isReplacedLayoutNeeded(transition: OverlayLayoutTransition, nowMs: number): boolean {
    return transition.neededUntilEpochMs !== undefined && nowMs < transition.neededUntilEpochMs;
}
