import { readALTargetGroupRef, type ALMessage } from '../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../al-contracts/al-frozen-multicast-audience.ts';
import {
    planALMessageHandling,
    resolveALOutboundStoreDurability,
    resolveALQosNormalizationInput,
    type ALMessageHandlingPlan,
    type ALQosInputProvider
} from '../al-contracts/al-policy.ts';
import type { ALOutboundMessageRuntime } from '../alm/outbound/al-outbound-message-runtime.ts';
import { isOverlayForGroupRef } from '../api/api-type-utils.ts';
import { isRoutedRoomLayoutOverlay } from '../repository/is-accepted-room-layout-overlay.ts';
import type { OverlayMulticasterContext } from './overlay-multicast-contracts.ts';
import type { RtcOutboundObservation } from './read-rtc-outbound-observation.ts';
import { resolveRtcReplacedLayoutContext } from './room-authority/resolve-rtc-replaced-layout-context.ts';
import {
    resolveRtcRoomOwnDepartureDenial,
    type RtcRoomAuthorityDenial
} from './room-authority/resolve-rtc-room-peer-denial.ts';
import {
    computeRtcRoomSnapshotAdmission,
    type RtcRoomSnapshotAdmission
} from './room-authority/rtc-room-snapshot-admission.ts';
import {
    isRtcUnfrozenRoomMessage,
    toRtcFrozenRoomMessage,
    type RtcFreezingOrigin
} from './web-rtc-overlay-frozen-audience.ts';

export type RtcCarrierGapAdmission = 'hand-over' | 'hold';

export interface ComputeRtcOutboundCarrierAvailabilityInput {
    readonly message: ALMessage;
    readonly observation: RtcOutboundObservation;
    readonly selfPeerId: string;
    /** The page's principal, whose own member row says whether it has left the room it sends to. */
    readonly selfPrincipalId: string;
    /** What the leg does in a carrier gap; only one that holds goes out over the layout the session just replaced. */
    readonly carrierGap: RtcCarrierGapAdmission;
    readonly qosProvider: ALQosInputProvider;
}

/**
 * Whether the RTC carrier can take an origin message now. Only an explicitly foreign or removed overlay, or
 * the room authority's own refusal, refuses it; every other missing or stale observation is a carrier gap.
 */
export type RtcOutboundCarrierAvailability =
    | Readonly<{
        kind: 'available';
        admission: Extract<RtcRoomSnapshotAdmission, { kind: 'authorized' | 'not-room'; }>;
        context: OverlayMulticasterContext | undefined;
    }>
    | Readonly<{ kind: 'unavailable'; reason: string; admission: RtcRoomSnapshotAdmission; }>
    | Extract<RtcRoomSnapshotAdmission, { kind: 'pending' | 'unauthorized'; }>;

export function computeRtcOutboundCarrierAvailability(
    input: ComputeRtcOutboundCarrierAvailabilityInput
): RtcOutboundCarrierAvailability {
    const { message, observation } = input;
    const groupRef = readALTargetGroupRef(message);
    const overlay = observation.overlay;
    if (
        groupRef && overlay &&
        (overlay.state !== 'active' || !isOverlayForGroupRef(overlay, groupRef))
    ) {
        return {
            kind: 'unauthorized',
            cause: 'authority-rejected',
            reason: 'RTC selected topology is explicitly inactive or foreign'
        };
    }
    const departure = resolveOriginDepartureDenial(input);
    if (departure) {
        return departure;
    }
    const admission = computeRtcRoomSnapshotAdmission({
        message,
        snapshot: observation.room,
        overlay,
        layoutChanges: observation.layoutChanges,
        selfPeerId: input.selfPeerId,
        fromPeerId: undefined,
        recipientPeerId: undefined,
        ingressHopVerdict: 'judged',
        nowMs: observation.nowMs
    });
    const context = toRoutedOverlayContext(observation, input.selfPeerId);
    if (admission.kind === 'unauthorized' || admission.kind === 'not-room') {
        return admission.kind === 'unauthorized'
            ? admission
            : { kind: 'available', admission, context };
    }
    const gap = resolveRtcCarrierGap(observation, context);
    if (gap !== undefined) {
        return resolveOwnSendOverReplacedLayout(input) ?? { kind: 'unavailable', reason: gap, admission };
    }
    return admission.kind === 'pending' ? admission : { kind: 'available', admission, context };
}

/**
 * A page that read its own leave refuses its own room send before it goes out, carrier gap or not: the refusal is its
 * own, so no fallback carrier takes the send (D1104).
 */
function resolveOriginDepartureDenial(
    input: ComputeRtcOutboundCarrierAvailabilityInput
): RtcRoomAuthorityDenial | undefined {
    const { message, observation } = input;
    const groupRef = readALTargetGroupRef(message);
    return groupRef && observation.room && message.id.senderId === input.selfPeerId
        ? resolveRtcRoomOwnDepartureDenial(groupRef, observation.room, input.selfPrincipalId)
        : undefined;
}

/**
 * This session's own volatile room fanout while the layout its room names has not arrived: it goes out over the layout
 * just replaced, to the members the room has now, once a neighbour there is open. Any other send meets the carrier gap.
 */
function resolveOwnSendOverReplacedLayout(
    input: ComputeRtcOutboundCarrierAvailabilityInput
): Extract<RtcOutboundCarrierAvailability, { kind: 'available'; }> | undefined {
    const { message, observation, selfPeerId } = input;
    if (
        input.carrierGap === 'hand-over' || message.id.senderId !== selfPeerId || message.targets?.mode === 'unicast' ||
        observation.room?.group.transportState !== 'flowing'
    ) {
        return undefined;
    }
    const context = resolveRtcReplacedLayoutContext(observation);
    const admission = context && computeRtcRoomSnapshotAdmission({
        message,
        snapshot: context.room,
        overlay: context.overlay,
        layoutChanges: context.layoutChanges,
        selfPeerId,
        fromPeerId: undefined,
        recipientPeerId: undefined,
        ingressHopVerdict: 'judged',
        nowMs: context.nowMs
    });
    return admission?.kind === 'authorized' && isVolatileInCarrierGap(input, admission) &&
            admission.forwardingPeerIds.some((peerId) => observation.connectedPeerIds.includes(peerId))
        ? { kind: 'available', admission, context }
        : undefined;
}

/** Whether nothing keeps the send for later; a kept one waits for the layout that arrives, which may add a member. */
function isVolatileInCarrierGap(
    { message, observation, selfPeerId, qosProvider }: ComputeRtcOutboundCarrierAvailabilityInput,
    admission: RtcRoomSnapshotAdmission
): boolean {
    const { connectedPeerIds, nowMs } = observation;
    const handling = planRtcCarrierGapHandling(message, {
        admission,
        selfPeerId,
        connectedPeerIds,
        nowMs,
        qosProvider
    });
    return resolveALOutboundStoreDurability(handling.effective.durability.algo) === 'volatile';
}

/** The room and the layout `selfPeerId` routes over (`isRoutedRoomLayoutOverlay`); undefined while it holds none. */
export function toRoutedOverlayContext(
    observation: RtcOutboundObservation,
    selfPeerId: string
): OverlayMulticasterContext | undefined {
    const { overlayId, room, overlay, layoutChanges, nowMs } = observation;
    return overlayId && room && isRoutedRoomLayoutOverlay(overlay, room, selfPeerId)
        ? { overlayId, room, overlay, layoutChanges, nowMs }
        : undefined;
}

export function toRtcCarrierGapFrozenMessage(
    message: ALMessage,
    availability: RtcOutboundCarrierAvailability,
    origin: RtcFreezingOrigin
): ALMessage | undefined {
    if (
        availability.kind !== 'unavailable' || availability.admission.kind !== 'authorized' ||
        message.id.senderId !== origin.selfPeerId || !isRtcUnfrozenRoomMessage(message)
    ) {
        return undefined;
    }
    return toRtcFrozenRoomMessage(message, availability.admission, origin);
}

export interface IsRtcCarrierGapHeldInput {
    readonly message: ALMessage;
    /** The room authority the gap observed; recipients are unknown unless it authorized the room. */
    readonly admission: RtcRoomSnapshotAdmission;
    readonly handling: ALMessageHandlingPlan;
    readonly selfPeerId: string;
}

export function isRtcCarrierGapHeld(input: IsRtcCarrierGapHeldInput): boolean {
    const { message, handling } = input;
    const recipientsKnown = input.admission.kind === 'authorized';
    return message.id.senderId === input.selfPeerId &&
        readALTargetGroupRef(message) !== undefined &&
        !handling.dropReason && handling.forwarding.persist &&
        (!recipientsKnown || handling.forwarding.nextHopPeerIds.length > 0);
}

export interface PlanRtcCarrierGapHandlingInput {
    readonly admission: RtcRoomSnapshotAdmission;
    readonly selfPeerId: string;
    readonly connectedPeerIds: readonly string[];
    readonly nowMs: number;
    readonly qosProvider: ALQosInputProvider;
}

/** The handling plan of a send in a carrier gap: the room's authorized members stand in for its group and overlay. */
export function planRtcCarrierGapHandling(
    msg: ALMessage,
    input: PlanRtcCarrierGapHandlingInput
): ALMessageHandlingPlan {
    const potential = input.admission.kind === 'authorized' ? input.admission.memberPeerIds : [];
    const context = {
        selfPeerId: input.selfPeerId,
        connectedPeerIds: input.connectedPeerIds,
        groupMemberPeerIds: potential,
        overlayNeighborPeerIds: potential
    };
    return planALMessageHandling(
        msg,
        { ...context, nowMs: input.nowMs },
        resolveALQosNormalizationInput(msg, { ...context, direction: 'outbound' }, input.qosProvider)
    );
}

export function isRtcCarrierGapHandedOver(
    message: ALMessage,
    carrierGap: RtcCarrierGapAdmission
): boolean {
    return carrierGap === 'hand-over' && message.targets !== undefined &&
        message.targets.mode !== 'unicast';
}

export interface ToRtcHeldMessageAuthorityInput {
    readonly message: ALMessage;
    /** A dequeued message the carrier held before it had copies to prepare. */
    readonly heldWithoutCopies: boolean;
    readonly admissions: readonly RtcRoomSnapshotAdmission[];
}

export function toRtcHeldMessageAuthority(
    input: ToRtcHeldMessageAuthorityInput
): ALOutboundMessageRuntime.PendingAdmissionAuthority {
    if (
        input.heldWithoutCopies &&
        resolveALFrozenMulticastAudience(input.message.targets)?.recipientPeerIds.length === 0
    ) {
        return { status: 'authorized' };
    }
    const denial = input.admissions.find((admission) =>
        admission.kind === 'pending' || admission.kind === 'unauthorized'
    );
    if (denial?.kind === 'pending') {
        return { status: 'not-ready', reason: denial.reason, retryAfterMs: 50 };
    }
    return denial?.kind === 'unauthorized'
        ? { status: 'rejected', reason: denial.reason }
        : { status: 'authorized' };
}

function resolveRtcCarrierGap(
    observation: RtcOutboundObservation,
    context: OverlayMulticasterContext | undefined
): string | undefined {
    const room = observation.room;
    if (!room) {
        return 'RTC room authority is not observed yet';
    }
    const identity = room.group.acceptedLayoutIdentity;
    if (room.group.transportState !== 'flowing') {
        return 'RTC room transport is halted';
    }
    if (!identity || identity.state !== 'active') {
        return 'RTC room has no accepted layout';
    }
    return context === undefined
        ? 'RTC room has no cached overlay that is its exact accepted layout'
        : undefined;
}
