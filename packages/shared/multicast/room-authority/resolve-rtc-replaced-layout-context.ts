import {
    isLayoutTransitionInsideWindow,
    isLayoutTransitionReplacedBy
} from '../../repository/overlay-layout-transition.ts';
import type { OverlayMulticasterContext } from '../overlay-multicast-contracts.ts';
import type { RtcOutboundObservation } from '../read-rtc-outbound-observation.ts';
import { computeReplacedLayoutForwardingMs } from './resolve-rtc-room-routing-edges.ts';

/**
 * The layout a session may still route a room's frames over while its accepted slot is empty: the one it replaced last,
 * when the room names its replacer accepted and that layout has not arrived. It holds for the forwarding half of the
 * overlap, from the instant it was replaced, and only as topology: the room, and so its members, are the observed ones.
 * The layouts replaced before it stay its history.
 */
export function resolveRtcReplacedLayoutContext(
    observation: RtcOutboundObservation
): OverlayMulticasterContext | undefined {
    const { overlayId, room, overlay, layoutChanges, nowMs } = observation;
    const [newest, ...older] = layoutChanges.transitions;
    const namedIdentity = room?.group.acceptedLayoutIdentity;
    if (!overlayId || !room || !namedIdentity || overlay !== undefined || newest === undefined) {
        return undefined;
    }
    const forwardingMs = computeReplacedLayoutForwardingMs(layoutChanges.replacedLayoutOverlapMs);
    return isLayoutTransitionReplacedBy(newest, room.group, namedIdentity) &&
            isLayoutTransitionInsideWindow(newest, nowMs, forwardingMs)
        ? { overlayId, room, overlay: newest.replaced, layoutChanges: { ...layoutChanges, transitions: older }, nowMs }
        : undefined;
}
