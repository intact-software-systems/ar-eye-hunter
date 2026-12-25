import type { ALMessage } from '../al-contracts/al-contract.ts';
import { planALMessageHandling, type ALQosNormalizationInput } from '../al-contracts/al-policy.ts';
import type { PeerId } from '../api/api-config.ts';
import type { WebRtcConnectionService } from '../services/web-rtc-connection-service.ts';
import { toRtcServedRecipientPeerIds } from './dispatch-plan/to-rtc-served-recipient-peer-ids.ts';
import type {
    OverlayMulticastDispatchPlan,
    OverlayMulticasterContext,
    OverlayMulticastForwarding,
    WebRtcOverlayMulticaster
} from './overlay-multicast-contracts.ts';
import {
    computeRtcRoomSnapshotAdmission,
    toRtcRoomSnapshotHandlingPlan
} from './room-authority/rtc-room-snapshot-admission.ts';
import { toALLayoutPlanningContext } from './room-authority/to-al-layout-planning-context.ts';
import { toRtcTransportVisitedPeerIds } from './to-rtc-transport-visited-peer-ids.ts';

export class WebRtcOverlayMulticastService implements WebRtcOverlayMulticaster {
    public readonly overlayId: string;
    public readonly connectionService: WebRtcConnectionService;

    constructor(overlayId: string, connectionService: WebRtcConnectionService) {
        this.overlayId = overlayId;
        this.connectionService = connectionService;
    }

    createOriginatingPlan(
        msg: ALMessage,
        context: OverlayMulticasterContext,
        qos?: ALQosNormalizationInput
    ): OverlayMulticastDispatchPlan {
        return this.createDispatchPlan(msg, context, { fromPeerId: undefined, awaitedChildPeerIds: [], qos });
    }

    createForwardingPlan(
        msg: ALMessage,
        context: OverlayMulticasterContext,
        forwarding: OverlayMulticastForwarding
    ): OverlayMulticastDispatchPlan {
        return this.createDispatchPlan(msg, context, forwarding);
    }

    private createDispatchPlan(
        msg: ALMessage,
        context: OverlayMulticasterContext,
        forwarding: OverlayMulticastForwarding
    ): OverlayMulticastDispatchPlan {
        const selfPeerId = this.connectionService.input.sessionId;
        const admission = computeRtcRoomSnapshotAdmission({
            message: msg,
            snapshot: context.room,
            overlay: context.overlay,
            layoutChanges: context.layoutChanges,
            selfPeerId,
            fromPeerId: forwarding.fromPeerId,
            recipientPeerId: undefined,
            ingressHopVerdict: 'judged',
            nowMs: context.nowMs
        });
        const policyMessage = forwarding.fromPeerId === undefined ? msg : {
            ...msg,
            forwarding: { ...msg.forwarding, nextHopPeerIds: undefined }
        };
        const layouts = toALLayoutPlanningContext(admission, context.overlay);
        const plan = planALMessageHandling(policyMessage, {
            nowMs: context.nowMs,
            selfPeerId,
            fromPeerId: forwarding.fromPeerId,
            connectedPeerIds: this.connectionService.readyPeerIdsForLane(),
            awaitedChildPeerIds: forwarding.awaitedChildPeerIds,
            ...layouts
        }, forwarding.qos);
        const handlingPlan = toRtcRoomSnapshotHandlingPlan(plan, admission, forwarding.fromPeerId);
        if (handlingPlan.dropReason) {
            return { handlingPlan, transportMessages: [] };
        }
        const nextHopPeerIds = handlingPlan.forwarding.nextHopPeerIds;
        return {
            handlingPlan,
            transportMessages: this.toTransportCopies(msg, nextHopPeerIds, forwarding),
            servedRecipientPeerIds: toRtcServedRecipientPeerIds({ msg, selfPeerId, nextHopPeerIds, layouts })
        };
    }

    /** An awaited child is not visited yet: while its channel is closed, another session may still serve it. */
    private toTransportCopies(
        msg: ALMessage,
        nextHopPeerIds: readonly PeerId[],
        forwarding: OverlayMulticastForwarding
    ): readonly ALMessage[] {
        const visitedPeerIds = toRtcTransportVisitedPeerIds({
            visitedPeerIds: msg.diagnostics?.visitedPeerIds,
            selfPeerId: this.connectionService.input.sessionId,
            nextHopPeerIds: nextHopPeerIds.filter((peerId) => !forwarding.awaitedChildPeerIds.includes(peerId))
        });
        const ttlHops = forwarding.fromPeerId !== undefined && msg.constraints?.ttlHops !== undefined
            ? msg.constraints.ttlHops - 1
            : msg.constraints?.ttlHops;
        return nextHopPeerIds.map((peerId) => ({
            ...msg,
            forwarding: { ...msg.forwarding, overlayId: this.overlayId, nextHopPeerIds: [peerId] },
            constraints: msg.constraints ? { ...msg.constraints, ttlHops } : msg.constraints,
            diagnostics: { ...msg.diagnostics, visitedPeerIds }
        }));
    }
}
