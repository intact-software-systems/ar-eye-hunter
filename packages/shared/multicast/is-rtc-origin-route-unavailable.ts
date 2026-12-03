import type { ALMessage } from '../al-contracts/al-contract.ts';
import { resolveALOwnedChildPeerIds } from '../al-contracts/resolve-al-owned-child-peer-ids.ts';
import type { RtcOutboundCarrierAvailability } from './compute-rtc-outbound-carrier-availability.ts';
import { toALLayoutPlanningContext } from './room-authority/to-al-layout-planning-context.ts';
import { toRtcOriginFrozenMessage, type RtcFreezingOrigin } from './web-rtc-overlay-frozen-audience.ts';

export interface IsRtcOriginRouteUnavailableInput {
    readonly message: ALMessage;
    readonly availability: RtcOutboundCarrierAvailability;
    /** This session, and a granted publication's subscribe holders, which an unfrozen send is frozen to as it is sent. */
    readonly origin: RtcFreezingOrigin;
    readonly readyPeerIds: readonly string[];
}

/**
 * This session's own send owns children, over the accepted layout and, in the first half of its overlap, a replaced
 * layout, and none of them is ready.
 */
export function isRtcOriginRouteUnavailable(input: IsRtcOriginRouteUnavailableInput): boolean {
    const { message, availability, origin } = input;
    const { selfPeerId } = origin;
    if (
        message.id.senderId !== selfPeerId ||
        availability.kind !== 'available' || availability.admission.kind !== 'authorized' || !availability.context
    ) {
        return false;
    }
    const frozen = toRtcOriginFrozenMessage(message, availability.context, origin);
    const ownedChildPeerIds = resolveALOwnedChildPeerIds(frozen, {
        nowMs: availability.context.nowMs,
        selfPeerId,
        ...toALLayoutPlanningContext(availability.admission, availability.context.overlay)
    });
    return ownedChildPeerIds.length > 0 &&
        ownedChildPeerIds.every((peerId) => !input.readyPeerIds.includes(peerId));
}
