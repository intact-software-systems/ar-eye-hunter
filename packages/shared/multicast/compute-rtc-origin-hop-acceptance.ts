import type { ALMessage } from '../al-contracts/al-contract.ts';
import { resolveALOwnedChildPeerIds } from '../al-contracts/owned-children/resolve-al-owned-child-peer-ids.ts';
import type { ALDeliveryHopAcceptance } from '../alm/delivery/al-delivery-lifecycle.ts';
import type { RtcOutboundCarrierAvailability } from './compute-rtc-outbound-carrier-availability.ts';
import { toALLayoutPlanningContext } from './room-authority/to-al-layout-planning-context.ts';
import { toRtcOriginFrozenMessage, type RtcFreezingOrigin } from './web-rtc-overlay-frozen-audience.ts';

export interface ComputeRtcOriginHopAcceptanceInput {
    readonly message: ALMessage;
    readonly availability: RtcOutboundCarrierAvailability;
    /** This session, and a granted publication's subscribe holders, which an unfrozen send is frozen to as it is sent. */
    readonly origin: RtcFreezingOrigin;
    readonly readyPeerIds: readonly string[];
}

/**
 * This session's own send over an authorized layout: the children it owns, over the accepted layout and, in the first
 * half of its overlap, a replaced layout, split by whether their lane is open. Undefined for any other send.
 */
export function computeRtcOriginHopAcceptance(
    input: ComputeRtcOriginHopAcceptanceInput
): ALDeliveryHopAcceptance | undefined {
    const { message, availability, origin } = input;
    const { selfPeerId } = origin;
    if (
        message.id.senderId !== selfPeerId ||
        availability.kind !== 'available' || availability.admission.kind !== 'authorized' || !availability.context
    ) {
        return undefined;
    }
    const frozen = toRtcOriginFrozenMessage(message, availability.context, origin);
    const ownedChildPeerIds = resolveALOwnedChildPeerIds(frozen, {
        nowMs: availability.context.nowMs,
        selfPeerId,
        connectedPeerIds: input.readyPeerIds,
        ...toALLayoutPlanningContext(availability.admission, availability.context.overlay)
    });
    return {
        acceptedPeerIds: ownedChildPeerIds.filter((peerId) => input.readyPeerIds.includes(peerId)),
        refusedPeerIds: ownedChildPeerIds.filter((peerId) => !input.readyPeerIds.includes(peerId))
    };
}

/**
 * The send owns no ready child: those it owns are refused, or its layout leaves it none, as one that places none of
 * its frozen recipients does (F1).
 */
export function isRtcOriginRouteUnavailable(acceptance: ALDeliveryHopAcceptance | undefined): boolean {
    return acceptance !== undefined && acceptance.acceptedPeerIds.length === 0;
}

/** The planned next hops among the ready owned children: a fan-out selection may address fewer than are ready. */
export function toRtcPlannedHopAcceptance(
    acceptance: ALDeliveryHopAcceptance | undefined,
    plannedNextHopPeerIds: readonly string[]
): ALDeliveryHopAcceptance | undefined {
    return acceptance && {
        acceptedPeerIds: acceptance.acceptedPeerIds.filter((peerId) => plannedNextHopPeerIds.includes(peerId)),
        refusedPeerIds: acceptance.refusedPeerIds
    };
}
