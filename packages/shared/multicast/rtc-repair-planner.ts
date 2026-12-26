import { readALTargetGroupRef, type ALMessage } from '../al-contracts/al-contract.ts';
import type { ALQosEffectivePolicy } from '../al-contracts/al-policy.ts';
import { isALHopReceiptMode } from '../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundDispatchPlan, ALOutboundRepairRequest } from '../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../alm/outbound/al-outbound-transport-message.ts';
import type { OverlayInfo, PeerId } from '../api/api-config.ts';
import type { GroupSnapshot } from '../api/group-types.ts';
import type { ReadableKeyedValues } from '../cache/RepositoryInterfaces.ts';
import { toRtcLateHopsExpectedPlan } from './dispatch-plan/to-rtc-late-hops-expected-plan.ts';
import type { RtcLayoutsInForce } from './dispatch-plan/to-rtc-served-recipient-peer-ids.ts';
import {
    toRtcTargetedRepairDispatchPlan,
    toRtcTargetedRepairRefusalPlan
} from './dispatch-plan/to-rtc-targeted-repair-dispatch-plan.ts';
import type { RtcSignedPublicationCarrier } from './publication/rtc-signed-publication-carrier.ts';
import { readRtcGroupSnapshotByRef, type RtcOutboundObservation } from './read-rtc-outbound-observation.ts';
import { toRtcAcceptedOverlayAdjacency } from './resolve-rtc-upstream-peer-id.ts';
import {
    computeRtcRoomSnapshotAdmission,
    type RtcRoomSnapshotAdmission
} from './room-authority/rtc-room-snapshot-admission.ts';
import { toALLayoutPlanningContext } from './room-authority/to-al-layout-planning-context.ts';
import { toRtcFrozenAudienceRepairPlan } from './web-rtc-overlay-frozen-audience.ts';
import { planRtcFailedPeerRepair, type RtcRepairRouting } from './web-rtc-overlay-missing-recipient-repair.ts';

export namespace RtcRepairPlanner {
    export interface Dependencies {
        readonly selfPeerId: string;
        readonly readyPeerIdsForLane: () => readonly PeerId[];
        readonly groupCache: ReadableKeyedValues<string, GroupSnapshot>;
        readonly overlayCache: ReadableKeyedValues<string, OverlayInfo>;
        readonly nowMs: () => number;
        readonly readOutboundObservation: (msg: ALMessage) => RtcOutboundObservation;
        /** The policy the origin sends the message with. */
        readonly readOutgoingEffectivePolicy: (msg: ALMessage) => ALQosEffectivePolicy;
        /** The origin's re-plan of a retained message, as its receipt retry plans it. */
        readonly replanOutgoingMessage: (msg: ALMessage) => ALOutboundDispatchPlan<ALOutboundTransportMessage>;
        /** The children the accepted layout gives this session's own message whose channel is closed now. */
        readonly readClosedChildPeerIds: (msg: ALMessage) => readonly string[];
    }

    export interface Repair {
        readonly msg: ALMessage;
        readonly request: ALOutboundRepairRequest;
        /** The late children a `hop` or `subtree` receipt of this session's own message goes on expecting; else none. */
        readonly lateChildPeerIds: readonly string[];
        /** The children that receipt expects since a retry over a newer layout found their channel closed: none has a copy. */
        readonly unsentChildPeerIds: readonly string[];
        readonly isRepairTargetAdmitted: RtcSignedPublicationCarrier.RepairTargetAdmission;
    }
}

/** A repair's room authority, with the layouts it routes the repaired copies over. */
interface RtcRepairAdmission {
    readonly admission: RtcRoomSnapshotAdmission;
    readonly layouts: RtcLayoutsInForce;
}

/**
 * The RTC lane's plan of a repair: a targeted repair's one copy to the peer that asked, or a receipt retry for the peers
 * the receipt failed, each over the room authority and the layouts in force when it is planned.
 */
export class RtcRepairPlanner {
    readonly #dependencies: RtcRepairPlanner.Dependencies;

    constructor(dependencies: RtcRepairPlanner.Dependencies) {
        this.#dependencies = dependencies;
    }

    planRepairMessage(repair: RtcRepairPlanner.Repair): ALOutboundDispatchPlan<ALOutboundTransportMessage> | undefined {
        const plan = this.planRepairDispatch(repair);
        if (plan === undefined) {
            return undefined;
        }
        // A `hop` repair replaces the expected hops; an open child that never answered is no late one (D1118).
        return toRtcLateHopsExpectedPlan(plan, [
            ...repair.lateChildPeerIds,
            ...this.readClosedUnsentChildPeerIds(repair, plan)
        ]);
    }

    /**
     * The closed children of the accepted layout that the retry's plan leaves out, as one that a newer layout gave this
     * session: a `hop` or `subtree` retry sends them nothing, and the message is not confirmed without them. Under `hop`
     * one that a layout took away and a newer one gave back can hold an earlier copy.
     */
    private readClosedUnsentChildPeerIds(
        { msg, request, unsentChildPeerIds }: RtcRepairPlanner.Repair,
        plan: ALOutboundDispatchPlan<ALOutboundTransportMessage>
    ): readonly string[] {
        const { ackTracking } = plan;
        if (ackTracking === undefined || !isALHopReceiptMode(ackTracking.mode) || request.requestedByPeerId) {
            return [];
        }
        const knownPeerIds = new Set([
            ...ackTracking.expectedPeerIds,
            ...request.confirmedPeerIds,
            ...request.failedPeerIds.filter((peerId) => !unsentChildPeerIds.includes(peerId)),
            ...request.refusedPeerIds
        ]);
        return this.#dependencies.readClosedChildPeerIds(msg).filter((peerId) => !knownPeerIds.has(peerId));
    }

    private planRepairDispatch(
        repair: RtcRepairPlanner.Repair
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> | undefined {
        const { msg, request, isRepairTargetAdmitted } = repair;
        const { selfPeerId } = this.#dependencies;
        if (request.requestedByPeerId) {
            return toRtcFrozenAudienceRepairPlan(
                this.planTargetedRepairDispatch(msg, request.requestedByPeerId, request),
                selfPeerId
            );
        }
        const isOwedByLateChildrenAlone = this.isOwedByLateChildrenAlone(repair);
        const readyPeerIds = this.#dependencies.readyPeerIdsForLane();
        if (
            request.failedPeerIds.length === 0 ||
            isOwedByLateChildrenAlone && !repair.unsentChildPeerIds.some((peerId) => readyPeerIds.includes(peerId))
        ) {
            return undefined;
        }
        // A retry goes round the hops that failed; a child without a copy is none, and gets one once its channel is open:
        // it alone, if every other hop confirmed or is late.
        const failedPeerIds = isOwedByLateChildrenAlone
            ? [...request.confirmedPeerIds, ...repair.lateChildPeerIds]
            : request.failedPeerIds.filter((peerId) => !repair.unsentChildPeerIds.includes(peerId));
        return planRtcFailedPeerRepair({
            msg,
            request: { ...request, failedPeerIds },
            selfPeerId,
            readRepairRouting: () => this.readRepairRouting(msg),
            planOutgoingMessage: (repairMsg) => this.#dependencies.replanOutgoingMessage(repairMsg),
            isRepairTargetAdmitted
        });
    }

    /**
     * A `hop` or `subtree` receipt that only late children still owe is repaired by none once every other hop of the
     * accepted layout confirmed: they get nothing again. A hop that a newer layout added still gets its copy.
     */
    private isOwedByLateChildrenAlone(repair: RtcRepairPlanner.Repair): boolean {
        const { msg, request } = repair;
        const lateChildPeerIds = [...repair.lateChildPeerIds, ...repair.unsentChildPeerIds];
        if (!request.failedPeerIds.every((peerId) => lateChildPeerIds.includes(peerId))) {
            return false;
        }
        const hopPeerIds = this.readRepairRouting(msg).adjacency?.nextHopsBySessionId[this.#dependencies.selfPeerId] ??
            [];
        return hopPeerIds.every((peerId) =>
            request.confirmedPeerIds.includes(peerId) || lateChildPeerIds.includes(peerId)
        );
    }

    private planTargetedRepairDispatch(
        msg: ALMessage,
        peerId: string,
        request: ALOutboundRepairRequest
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> | undefined {
        const { selfPeerId } = this.#dependencies;
        if (peerId === selfPeerId || !this.#dependencies.readyPeerIdsForLane().includes(peerId)) {
            return undefined;
        }
        const { admission, layouts } = this.readRepairAdmission(
            msg,
            peerId,
            this.#dependencies.readOutboundObservation(msg)
        );
        if (admission.kind === 'unauthorized' || admission.kind === 'pending') {
            return toRtcTargetedRepairRefusalPlan(msg, admission.kind);
        }
        return toRtcTargetedRepairDispatchPlan({
            msg,
            peerId,
            selfPeerId,
            repair: request.repair,
            effective: this.#dependencies.readOutgoingEffectivePolicy(msg),
            dispatch: this.#dependencies.replanOutgoingMessage(msg),
            layouts,
            refusedPeerIds: request.refusedPeerIds
        });
    }

    /** The accepted layout's adjacency and the layouts in force, both from one observation of the message's room. */
    private readRepairRouting(msg: ALMessage): RtcRepairRouting {
        const observation = this.#dependencies.readOutboundObservation(msg);
        return {
            adjacency: toRtcAcceptedOverlayAdjacency(observation, this.#dependencies.selfPeerId),
            layouts: this.readRepairAdmission(msg, undefined, observation).layouts
        };
    }

    private readRepairAdmission(
        msg: ALMessage,
        recipientPeerId: string | undefined,
        observation: RtcOutboundObservation
    ): RtcRepairAdmission {
        const { groupCache, overlayCache } = this.#dependencies;
        const roomRef = readALTargetGroupRef(msg);
        const overlay = observation.overlayId ? overlayCache.read(observation.overlayId) : undefined;
        const admission = computeRtcRoomSnapshotAdmission({
            message: msg,
            snapshot: roomRef ? readRtcGroupSnapshotByRef(groupCache, roomRef) : undefined,
            overlay,
            layoutChanges: observation.layoutChanges,
            selfPeerId: this.#dependencies.selfPeerId,
            fromPeerId: undefined,
            recipientPeerId,
            ingressHopVerdict: 'judged',
            nowMs: this.#dependencies.nowMs()
        });
        return { admission, layouts: toALLayoutPlanningContext(admission, overlay) };
    }
}
