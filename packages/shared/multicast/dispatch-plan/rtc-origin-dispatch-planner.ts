import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../../al-contracts/al-control-type-ids.ts';
import {
    normalizeALQosPolicy,
    resolveALQosNormalizationInput,
    shouldAwaitALRoute,
    type ALQosInputProvider,
    type ALQosNormalizationInput
} from '../../al-contracts/al-policy.ts';
import type { ALDeliveryHopAcceptance } from '../../alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundDispatchPlan
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import type { OverlayId, PeerId } from '../../api/api-config.ts';
import { readGroupMemberSessionIds } from '../../api/group-client-views.ts';
import { NotReadyException } from '../../queuebox/resource-inbox/not-ready-exception.ts';
import type { TransportFaultPort } from '../../transport-faults/transport-fault-port.ts';
import type { RtcDataChannelHealth } from '../../webrtc/qrtc-data-channel.ts';
import { computeRtcBackpressure } from '../compute-rtc-backpressure.ts';
import {
    computeRtcOriginHopAcceptance,
    isRtcOriginRouteUnavailable,
    toRtcPlannedHopAcceptance
} from '../compute-rtc-origin-hop-acceptance.ts';
import type { RtcOutboundCarrierAvailability } from '../compute-rtc-outbound-carrier-availability.ts';
import type { RtcLiveLinkPace } from '../live-pace/rtc-live-link-pace.ts';
import type {
    OverlayMulticastDispatchPlan,
    OverlayMulticasterContext,
    OverlayMulticastOrigination,
    WebRtcOverlayMulticaster
} from '../overlay-multicast-contracts.ts';
import type { RtcFreezingOrigin } from '../web-rtc-overlay-frozen-audience.ts';
import { resolveRtcUnplacedAudienceHold } from './resolve-rtc-unplaced-audience-hold.ts';
import {
    NO_RTC_LATE_CHILDREN,
    type RtcLateChildCopies,
    type RtcLateChildren
} from './rtc-late-child-copies.ts';
import { isRtcAdmissionStage, RTC_STORED_SEND_STAGES, type RtcOutgoingPlanStage } from './rtc-outgoing-plan-stage.ts';
import { toRtcLateHopsExpectedPlan } from './to-rtc-late-hops-expected-plan.ts';
import { toRtcNoRouteDispatchPlan } from './to-rtc-no-route-dispatch-plan.ts';
import { toRtcOutboundDispatch } from './to-rtc-planned-outbound-dispatch.ts';

export namespace RtcOriginDispatchPlanner {
    /** What planning reads of the session's channels: which are open, and how full each one is. */
    export interface Connection {
        readyPeerIdsForLane(): readonly PeerId[];
        readPeer(peerId: PeerId): Readonly<{ channel: Channel | undefined; }> | undefined;
    }

    export interface Channel {
        readHealth(): Pick<RtcDataChannelHealth, 'readyState' | 'bufferedAmount' | 'flowControl'>;
    }

    export interface Dependencies {
        readonly selfPeerId: string;
        readonly connectionService: Connection;
        readonly qosProvider: ALQosInputProvider;
        readonly faultPort: TransportFaultPort;
        readonly liveLinkPace: Pick<RtcLiveLinkPace, 'takeHeldPeerIds'>;
        readonly nowMs: () => number;
        readonly lateChildCopies: Pick<RtcLateChildCopies, 'readLateChildren'>;
        readonly readMulticaster: (overlayId: OverlayId) => WebRtcOverlayMulticaster;
        /** Whether the carrier takes the own message now, with the layout it goes out over. */
        readonly readCarrierAvailability: (msg: ALMessage) => RtcOutboundCarrierAvailability;
        readonly toFreezingOrigin: (msg: ALMessage) => RtcFreezingOrigin;
    }
}

interface ReadRtcOriginLateChildrenInput {
    readonly msg: ALMessage;
    readonly context: OverlayMulticasterContext;
    readonly qos: ALQosNormalizationInput;
    /** Undefined for a dispatch that adds no wait. */
    readonly acceptance: ALDeliveryHopAcceptance | undefined;
    readonly stage: RtcOutgoingPlanStage;
}

/** Plans the copies of this session's own message once the carrier takes it: over a layout, or to the peer it names. */
export class RtcOriginDispatchPlanner {
    readonly #dependencies: RtcOriginDispatchPlanner.Dependencies;

    constructor(dependencies: RtcOriginDispatchPlanner.Dependencies) {
        this.#dependencies = dependencies;
    }

    /** A message to the one peer it names waits for no channel. */
    planDirect(msg: ALMessage, plan: OverlayMulticastDispatchPlan): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        return this.planOutbound(msg, plan, []);
    }

    /** An admission whose every ready next hop is backpressured is planned again with that live state (D184). */
    planOverOverlay(
        msg: ALMessage,
        context: OverlayMulticasterContext,
        stage: RtcOutgoingPlanStage
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        const { readCarrierAvailability, readMulticaster } = this.#dependencies;
        const multicaster = readMulticaster(context.overlayId);
        const qos = this.readQosInput(msg, context);
        // A receipt's retry adds no wait: the copies its first dispatch waits with go on waiting.
        const acceptance = stage === 'replan' ? undefined : this.readHopAcceptance(msg, readCarrierAvailability(msg));
        const { awaitedPeerIds, leftOutPeerIds } = this.readLateChildren({ msg, context, qos, acceptance, stage });
        if (leftOutPeerIds.length > 0 && awaitedPeerIds.length === 0 && isRtcOriginRouteUnavailable(acceptance)) {
            return toRtcNoRouteDispatchPlan(msg, 'with every late child at the bound of its kept copies');
        }
        const origination: OverlayMulticastOrigination = { awaitedChildPeerIds: awaitedPeerIds, qos };
        const plan = multicaster.createOriginatingPlan(msg, context, origination);
        if (stage === 'hand-over' && !plan.handlingPlan.dropReason && isRtcOriginRouteUnavailable(acceptance)) {
            return { ...toRtcNoRouteDispatchPlan(msg, 'without a ready accepted RTC edge'), hopAcceptance: acceptance };
        }
        const planned = isRtcAdmissionStage(stage) && this.decideBackpressure(msg, plan)
            ? multicaster.createOriginatingPlan(msg, context, {
                ...origination,
                qos: { ...qos, live: { ...qos.live, backpressured: true } }
            })
            : plan;
        const hold = resolveRtcUnplacedAudienceHold({
            msg,
            plan: planned,
            awaitedPeerIds,
            overlay: context.overlay,
            stage
        });
        if (hold.kind === 'waiting') {
            throw new NotReadyException(50, hold.reason);
        }
        const stated = RTC_STORED_SEND_STAGES.has(stage) ? undefined : acceptance;
        const outbound = hold.kind === 'held'
            ? hold.plan
            : this.planOutbound(msg, this.toPacedPlan(msg, planned), awaitedPeerIds);
        return {
            ...toRtcLateHopsExpectedPlan(outbound, leftOutPeerIds),
            hopAcceptance: toRtcPlannedHopAcceptance(stated, planned.handlingPlan.forwarding.nextHopPeerIds)
        };
    }

    /** The owned children of this session's own send, split by whether their lane is open now. */
    readHopAcceptance(
        msg: ALMessage,
        availability: RtcOutboundCarrierAvailability
    ): ALDeliveryHopAcceptance | undefined {
        const { connectionService, toFreezingOrigin } = this.#dependencies;
        return computeRtcOriginHopAcceptance({
            message: msg,
            availability,
            origin: toFreezingOrigin(msg),
            readyPeerIds: connectionService.readyPeerIdsForLane()
        });
    }

    /** The children the accepted layout gives this session's own send whose channel is closed now. */
    readClosedChildPeerIds(msg: ALMessage): readonly string[] {
        const { connectionService, lateChildCopies, readCarrierAvailability } = this.#dependencies;
        const availability = readCarrierAvailability(msg);
        const acceptance = this.readHopAcceptance(msg, availability);
        if (acceptance === undefined || availability.kind !== 'available' || availability.context === undefined) {
            return [];
        }
        const { context } = availability;
        const { awaitedPeerIds, leftOutPeerIds } = lateChildCopies.readLateChildren({
            msg,
            fromPeerId: undefined,
            neighborPeerIds: acceptance.refusedPeerIds.filter((peerId) =>
                context.overlay.nextHopSessionIds.includes(peerId)
            ),
            readyPeerIds: connectionService.readyPeerIdsForLane(),
            qos: this.readQosInput(msg, context),
            plan: 'receipt'
        });
        return [...awaitedPeerIds, ...leftOutPeerIds];
    }

    private readQosInput(msg: ALMessage, context: OverlayMulticasterContext): ALQosNormalizationInput {
        const { connectionService, qosProvider, selfPeerId } = this.#dependencies;
        return resolveALQosNormalizationInput(
            msg,
            {
                direction: 'outbound',
                selfPeerId,
                connectedPeerIds: connectionService.readyPeerIdsForLane(),
                groupMemberPeerIds: readGroupMemberSessionIds(context.room),
                overlayNeighborPeerIds: context.overlay.nextHopSessionIds
            },
            qosProvider
        );
    }

    /**
     * The owned children the send waits for: those of the layout it goes out over, accepted or just replaced, whose
     * channel is closed. With none open, a send that the fallback carrier can take instead waits for none; and once a
     * child has all the copies kept for it, one that is stored or receipted is planned to every child and tried again.
     */
    private readLateChildren(input: ReadRtcOriginLateChildrenInput): RtcLateChildren {
        const { msg, context, qos, acceptance, stage } = input;
        const { connectionService, lateChildCopies } = this.#dependencies;
        if (acceptance !== undefined && stage === 'waiting') {
            return {
                awaitedPeerIds: [...acceptance.acceptedPeerIds, ...acceptance.refusedPeerIds],
                leftOutPeerIds: []
            };
        }
        const isUnavailable = isRtcOriginRouteUnavailable(acceptance);
        if (acceptance === undefined || isUnavailable && (stage === 'hand-over' || stage === 'leg-admission')) {
            return NO_RTC_LATE_CHILDREN;
        }
        const readyPeerIds = connectionService.readyPeerIdsForLane();
        const isTriedAgain = readyPeerIds.length === 0 && shouldAwaitALRoute(normalizeALQosPolicy(msg, qos).effective);
        const frame = {
            msg,
            fromPeerId: undefined,
            neighborPeerIds: acceptance.refusedPeerIds.filter((peerId) =>
                isTriedAgain || context.overlay.nextHopSessionIds.includes(peerId)
            ),
            readyPeerIds,
            qos
        };
        return isTriedAgain && lateChildCopies.readLateChildren({ ...frame, plan: 'receipt' }).leftOutPeerIds.length > 0
            ? NO_RTC_LATE_CHILDREN
            : lateChildCopies.readLateChildren({ ...frame, plan: 'dispatch' });
    }

    /**
     * Whether a dispatchable data origination meets backpressure: a scripted fault holds the carrier for it, spending
     * one of the fault's counts, or every ready next hop's reliable channel is full. A control or a plan with nothing
     * to send reads neither.
     */
    private decideBackpressure(msg: ALMessage, plan: OverlayMulticastDispatchPlan): boolean {
        const { connectionService, faultPort } = this.#dependencies;
        if (
            isALControlTypeId(msg.payload.typeId) || plan.handlingPlan.dropReason || plan.transportMessages.length === 0
        ) {
            return false;
        }
        if (faultPort.decideBackpressure('rtc', msg)) {
            return true;
        }
        return computeRtcBackpressure(
            plan.transportMessages.flatMap((copy) => {
                const peerId = copy.forwarding?.nextHopPeerIds?.[0];
                const health = peerId === undefined
                    ? undefined
                    : connectionService.readPeer(peerId)?.channel?.readHealth();
                return health?.readyState === 'open' ? [health] : [];
            })
        );
    }

    /** Leaves out the copies for links that a live value's pace holds. */
    private toPacedPlan(msg: ALMessage, plan: OverlayMulticastDispatchPlan): OverlayMulticastDispatchPlan {
        const { connectionService, liveLinkPace, nowMs } = this.#dependencies;
        const links = plan.transportMessages.flatMap((copy) => {
            const peerId = copy.forwarding?.nextHopPeerIds?.[0];
            const health = peerId === undefined
                ? undefined
                : connectionService.readPeer(peerId)?.channel?.readHealth();
            return peerId === undefined || health === undefined ? [] : [{ peerId, unsentBytes: health.bufferedAmount }];
        });
        const held = liveLinkPace.takeHeldPeerIds(msg.id.msgId, links, nowMs());
        const isSent = (copy: ALMessage | undefined) => !held.has(copy?.forwarding?.nextHopPeerIds?.[0] ?? '');
        return held.size === 0 ? plan : {
            ...plan,
            transportMessages: plan.transportMessages.filter(isSent),
            // Stated copy by copy, in the order of the copies.
            servedRecipientPeerIds: plan.servedRecipientPeerIds?.filter((_, index) =>
                isSent(plan.transportMessages[index])
            )
        };
    }

    private planOutbound(
        msg: ALMessage,
        plan: OverlayMulticastDispatchPlan,
        awaitedPeerIds: readonly string[]
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        const missingPeerId = this.readMissingImmediatePeer(plan, awaitedPeerIds);
        return missingPeerId === undefined ? toRtcOutboundDispatch(msg, plan) : {
            dropReason: `Skipping immediate RTC dispatch without RTC channel for peer ${missingPeerId}`,
            dropReasonCode: 'no-route',
            lane: 'volatile',
            msg,
            preparedMessages: []
        };
    }

    private readMissingImmediatePeer(
        plan: OverlayMulticastDispatchPlan,
        awaitedPeerIds: readonly string[]
    ): string | undefined {
        if (shouldAwaitALRoute(plan.handlingPlan.effective)) {
            return undefined;
        }
        return plan.transportMessages
            .map((message) => message.forwarding?.nextHopPeerIds?.[0])
            .find((peerId) =>
                peerId !== undefined && !awaitedPeerIds.includes(peerId) &&
                !this.#dependencies.connectionService.readPeer(peerId)?.channel
            );
    }
}
