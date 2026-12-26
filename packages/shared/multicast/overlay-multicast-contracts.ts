import type { ALMessage } from '../al-contracts/al-contract.ts';
import type { ALMessageHandlingPlan, ALQosNormalizationInput } from '../al-contracts/al-policy.ts';
import type {
    OverlayId,
    OverlayInfo,
    PeerId
} from '../api/api-config.ts';
import type { GroupSnapshot } from '../api/group-types.ts';
import type { RtcRoomLayoutChanges } from './room-authority/resolve-rtc-room-routing-edges.ts';

export interface OverlayMulticasterContext {
    readonly overlayId: OverlayId;
    readonly room: GroupSnapshot;
    readonly overlay: OverlayInfo;
    readonly layoutChanges: RtcRoomLayoutChanges;
    readonly nowMs: number;
}

export interface OverlayMulticastDispatchPlan {
    readonly handlingPlan: ALMessageHandlingPlan;
    readonly transportMessages: readonly ALMessage[];
    /**
     * The recipients each transport message serves, one entry per message (`toRtcServedRecipientPeerIds`); absent when
     * the plan has no frozen audience to serve, or a direct dispatch planned no overlay.
     */
    readonly servedRecipientPeerIds?: readonly (readonly string[])[];
}

export interface OverlayMulticastOrigination {
    /** The children the copy waits for while their channel is still closed. */
    readonly awaitedChildPeerIds: readonly PeerId[];
    readonly qos: ALQosNormalizationInput | undefined;
}

export interface OverlayMulticastForwarding extends OverlayMulticastOrigination {
    readonly fromPeerId: PeerId | undefined;
}

export interface WebRtcOverlayMulticaster {
    readonly overlayId: OverlayId;

    createOriginatingPlan(
        msg: ALMessage,
        context: OverlayMulticasterContext,
        origination: OverlayMulticastOrigination
    ): OverlayMulticastDispatchPlan;

    createForwardingPlan(
        msg: ALMessage,
        context: OverlayMulticasterContext,
        forwarding: OverlayMulticastForwarding
    ): OverlayMulticastDispatchPlan;
}

export type WebRtcOverlayMulticasterFactory = (
    overlayId: OverlayId
) => WebRtcOverlayMulticaster;
