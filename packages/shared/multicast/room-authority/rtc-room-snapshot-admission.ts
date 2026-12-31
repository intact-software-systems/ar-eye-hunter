import {
    isRoomScopedALMessage,
    readALTargetGroupRef,
    type ALMessage
} from '../../al-contracts/al-contract.ts';
import { resolveALAdmittedRoomAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALMessageDropReasonCode, ALMessageHandlingPlan } from '../../al-contracts/al-policy.ts';
import { resolveALRequestedAckAlgo } from '../../al-contracts/normalize-al-qos-policy.ts';
import type { ALOverlayLayout } from '../../al-contracts/owned-children/resolve-al-owned-child-peer-ids.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type { OverlayInfo } from '../../api/api-config.ts';
import { isSameGroupRef } from '../../api/api-type-utils.ts';
import { resolveRallarGroupLeaderSessionId } from '../../api/group-director.ts';
import type { GroupPresenceSession, GroupRef, GroupSnapshot } from '../../api/group-types.ts';
import { isHeldUntilNamedLayoutArrives } from '../../repository/is-accepted-room-layout-overlay.ts';
import type { Either } from '../../resilience/Either.ts';
import type {
    RtcPublicationAdmitted,
    RtcPublicationRefusal
} from '../publication/compute-rtc-publication-admission.ts';
import { resolveRtcRoomEdgeDenial } from './resolve-rtc-room-edge-denial.ts';
import {
    hasRtcRoomSessionLeft,
    resolveRtcRoomPeerDenial,
    resolveRtcRoomRosterPosition,
    resolveRtcRoomSenderDenial,
    toRtcRoomSessionObservation,
    type RtcRoomAuthorityDenial,
    type RtcRoomRosterPosition,
    type RtcRoomSessionObservation
} from './resolve-rtc-room-peer-denial.ts';
import {
    resolveRtcRoomRoutingEdges,
    type RtcRoomLayoutChanges,
    type RtcRoomRoutingEdges
} from './resolve-rtc-room-routing-edges.ts';

export interface RtcRoomSnapshotAdmissionInput {
    readonly message: ALMessage;
    readonly snapshot: GroupSnapshot | undefined;
    readonly overlay: OverlayInfo | undefined;
    readonly layoutChanges: RtcRoomLayoutChanges;
    readonly selfPeerId: string;
    readonly fromPeerId: string | undefined;
    readonly recipientPeerId: string | undefined;
    /**
     * `already-judged`: the copy was admitted by this session, so the hop it arrived over from `fromPeerId`, that peer's
     * session and its layout edge, is not judged again; `fromPeerId` still places the sender's roster and the floors.
     * Nor is a sender that has since left the room itself (`hasRtcRoomSessionLeft`): it was a member at the admission.
     */
    readonly ingressHopVerdict: 'judged' | 'already-judged';
    readonly nowMs: number;
}

export type RtcRoomSnapshotAdmission =
    | { readonly kind: 'not-room'; }
    | {
        readonly kind: 'authorized';
        /** The authorized sessions now: the tree a relay forwards over, a late joiner included. */
        readonly memberPeerIds: readonly string[];
        /** The same sessions with their principals, from which an origin narrows a principal audience. */
        readonly memberSessions: readonly GroupPresenceSession[];
        readonly forwardingPeerIds: readonly string[];
        /**
         * The edges of the replaced layouts a sender and a relay still forward over; else `null`.
         */
        readonly previousForwarding: ALOverlayLayout | null;
        readonly snapshotVersion: number;
        /** The room's leader the snapshot appoints and holds present, to which a `group-leader` send narrows. */
        readonly leaderSessionId: string | undefined;
        /** Only a session of the frozen audience delivers locally and counts as a logical recipient. */
        readonly deliversLocally: boolean;
        /** The sender left the room after this session admitted the copy, so `snapshot` attests its key no more. */
        readonly senderLeftSinceAdmission: boolean;
    }
    | RtcRoomAuthorityDenial;

interface RtcRoomAdmissionAuthority extends RtcRoomSessionObservation {
    readonly authorizedSessions: readonly GroupPresenceSession[];
    readonly authorizedPeerIds: readonly string[];
    readonly routingEdges: RtcRoomRoutingEdges;
    readonly isNamedLayoutAwaited: boolean;
    readonly senderLeftSinceAdmission: boolean;
}

const NO_RTC_ROOM_ROUTING_EDGES: RtcRoomRoutingEdges = {
    acceptedNeighborPeerIds: [],
    previous: null,
    admittedEdgePeerIds: [],
    awaitedEdgePeerIds: []
};

interface RtcRoomRefusal {
    readonly code: Extract<ALMessageDropReasonCode, 'not-yet-in-sync' | 'membership-fenced' | 'unauthorized'>;
    readonly dropReason: string;
}

export function computeRtcRoomSnapshotAdmission(input: RtcRoomSnapshotAdmissionInput): RtcRoomSnapshotAdmission {
    if (!isRoomScopedALMessage(input.message)) {
        return { kind: 'not-room' };
    }
    const roomRef = readALTargetGroupRef(input.message);
    if (!roomRef) {
        return {
            kind: 'unauthorized',
            cause: 'authority-rejected',
            reason: 'Room messages require a scoped group reference'
        };
    }
    const snapshot = input.snapshot;
    if (!snapshot) {
        return { kind: 'pending', reason: 'Awaiting a room authority observation' };
    }
    const authority = toRtcRoomAdmissionAuthority(input, roomRef, snapshot);
    const senderRoster = input.fromPeerId === undefined
        ? undefined
        : resolveRtcRoomRosterPosition(input.message, snapshot);
    return resolveRoomObservationDenial(roomRef, snapshot, input.nowMs) ??
        resolveRoomAuthorityDenial(input, authority, senderRoster) ??
        resolveRoomFloorDenial(input, snapshot, senderRoster) ??
        toAuthorizedRoomAdmission(input, authority, snapshot);
}

function toRtcRoomAdmissionAuthority(
    input: RtcRoomSnapshotAdmissionInput,
    roomRef: GroupRef,
    snapshot: GroupSnapshot
): RtcRoomAdmissionAuthority {
    const observation = toRtcRoomSessionObservation(roomRef, snapshot, input.nowMs);
    const authorizedSessions = snapshot.activeSessions.filter((session) =>
        resolveRtcRoomPeerDenial(observation, session.sessionId) === undefined
    );
    const authorizedPeerIds = authorizedSessions.map((session) => session.sessionId);
    const routingEdges = input.overlay === undefined ? NO_RTC_ROOM_ROUTING_EDGES : resolveRtcRoomRoutingEdges({
        roomRef,
        accepted: input.overlay,
        layoutChanges: input.layoutChanges,
        authorizedPeerIds,
        nowMs: input.nowMs
    });
    return {
        ...observation,
        authorizedSessions,
        authorizedPeerIds,
        routingEdges,
        isNamedLayoutAwaited: isHeldUntilNamedLayoutArrives(input.overlay, snapshot.group),
        senderLeftSinceAdmission: input.ingressHopVerdict === 'already-judged' &&
            hasRtcRoomSessionLeft(observation, input.message.id.senderId)
    };
}

export function toRtcRoomSnapshotHandlingPlan(
    plan: ALMessageHandlingPlan,
    admission: RtcRoomSnapshotAdmission,
    fromPeerId: string | undefined
): ALMessageHandlingPlan {
    if (admission.kind === 'authorized') {
        return admission.deliversLocally ? plan : toForwardOnlyHandlingPlan(plan);
    }
    if (admission.kind === 'not-room' || plan.dropReasonCode === 'expired') {
        return plan;
    }
    return toRtcRefusedHandlingPlan(plan, toRtcRoomRefusal(admission), fromPeerId);
}

/**
 * The publication admission of a frame that must carry a proof, or of a proof on one that needs none, on a plan its
 * room admission authorized or on the plan of a frame with no readable snapshot; a frame its room refused never reaches
 * it. A key or authority the receiver has not yet observed is not yet in sync, so the frame waits for the room to change;
 * every other refusal is unauthorized, with no NACK and no forward.
 */
export function toRtcPublicationHandlingPlan(
    plan: ALMessageHandlingPlan,
    admission: Either<RtcPublicationRefusal, RtcPublicationAdmitted>,
    fromPeerId: string | undefined
): ALMessageHandlingPlan {
    return admission.fold(
        (refusal) =>
            plan.dropReasonCode === 'expired'
                ? plan
                : toRtcRefusedHandlingPlan(plan, toRtcPublicationRefusal(refusal), fromPeerId),
        (admitted) => toRtcPublicationDeliveryPlan(plan, admitted.delivery, fromPeerId)
    );
}

function toRtcPublicationDeliveryPlan(
    plan: ALMessageHandlingPlan,
    delivery: RtcPublicationAdmitted['delivery'],
    fromPeerId: string | undefined
): ALMessageHandlingPlan {
    switch (delivery) {
        case 'deliver':
            return plan;
        case 'forward-only':
            return toForwardOnlyHandlingPlan(plan);
        case 'forward-not-subscribed':
            return toNotSubscribedHandlingPlan(plan, fromPeerId);
    }
}

/**
 * A frozen recipient that delivers nothing tells its hop so, toward the origin that counts it, and ends its hop with
 * an ACK that confirms no recipient. Only a receipt that counts recipients asks; a plan that drops with a NACK of its
 * own keeps that NACK.
 */
function toNotSubscribedHandlingPlan(
    plan: ALMessageHandlingPlan,
    fromPeerId: string | undefined
): ALMessageHandlingPlan {
    const forwardOnly = toForwardOnlyHandlingPlan(plan);
    if (!isALLogicalReceiptMode(plan.ack.algo) || fromPeerId === undefined || (plan.dropReason && plan.nack.enabled)) {
        return forwardOnly;
    }
    return {
        ...forwardOnly,
        ack: plan.dropReason === undefined ? { ...plan.ack, enabled: true } : plan.ack,
        nack: { enabled: true, toPeerId: fromPeerId, reason: 'not-subscribed', missingRanges: [] }
    };
}

function toRtcRefusedHandlingPlan(
    plan: ALMessageHandlingPlan,
    refusal: RtcRoomRefusal,
    fromPeerId: string | undefined
): ALMessageHandlingPlan {
    return {
        ...plan,
        dropReason: refusal.dropReason,
        dropReasonCode: refusal.code,
        localDelivery: { enabled: false, persist: false, deferred: false },
        forwarding: { enabled: false, persist: false, nextHopPeerIds: [] },
        ack: { enabled: false, algo: 'none', deferred: false },
        nack: {
            enabled: refusal.code !== 'unauthorized' && fromPeerId !== undefined,
            toPeerId: fromPeerId,
            reason: refusal.code,
            missingRanges: []
        },
        repair: { enabled: false, algo: 'none' }
    };
}

function toRtcPublicationRefusal(refusal: RtcPublicationRefusal): RtcRoomRefusal {
    return refusal.code === 'unknown-key' || refusal.code === 'authority-ahead'
        ? { code: 'not-yet-in-sync', dropReason: `not-yet-in-sync: ${refusal.code}` }
        : { code: 'unauthorized', dropReason: `unauthorized: ${refusal.code}` };
}

/**
 * The detail names which denial fired; the code stays at its head because `dropReason` is
 * what the inbound acceptance carries, and the receiver's room-authority refresh reads it.
 */
function toRtcRoomRefusal(denial: RtcRoomAuthorityDenial): RtcRoomRefusal {
    if (denial.kind === 'pending') {
        return { code: 'not-yet-in-sync', dropReason: `not-yet-in-sync: ${denial.reason}` };
    }
    return denial.cause === 'membership-fenced'
        ? { code: 'membership-fenced', dropReason: `membership-fenced: ${denial.reason}` }
        : { code: 'unauthorized', dropReason: 'unauthorized' };
}

/**
 * An unauthorized denial outranks a pending one, so a fenced sender is refused even while another peer is awaited. A
 * copy at ingress has a sender roster position, and its sender is judged on that roster; the origin's sender is a peer.
 * The arrival peer is judged only while its hop is (`ingressHopVerdict`), and a sender that left since is not.
 */
function resolveRoomAuthorityDenial(
    input: RtcRoomSnapshotAdmissionInput,
    authority: RtcRoomAdmissionAuthority,
    senderRoster: RtcRoomRosterPosition | undefined
): RtcRoomAuthorityDenial | undefined {
    const senderId = input.message.id.senderId;
    const arrivalPeerId = input.ingressHopVerdict === 'already-judged' ? undefined : input.fromPeerId;
    const otherPeerIds = new Set(
        [input.selfPeerId, arrivalPeerId, input.recipientPeerId].filter((peerId): peerId is string =>
            peerId !== undefined && peerId !== senderId
        )
    );
    const denials = [
        authority.senderLeftSinceAdmission
            ? undefined
            : senderRoster === undefined
            ? resolveRtcRoomPeerDenial(authority, senderId)
            : resolveRtcRoomSenderDenial(authority, senderId, senderRoster),
        ...Array.from(otherPeerIds, (peerId) => resolveRtcRoomPeerDenial(authority, peerId)),
        resolveRtcRoomEdgeDenial(input, authority)
    ];
    return denials.find((candidate) => candidate?.kind === 'unauthorized') ??
        denials.find((candidate) => candidate !== undefined);
}

/** The target floors apply at receiver/relay ingress; the origin's own authority is checked above. */
function resolveRoomFloorDenial(
    input: RtcRoomSnapshotAdmissionInput,
    snapshot: GroupSnapshot,
    senderRoster: RtcRoomRosterPosition | undefined
): RtcRoomAuthorityDenial | undefined {
    if (input.fromPeerId === undefined) {
        return undefined;
    }
    const targets = input.message.targets;
    const floor = targets && targets.mode !== 'unicast' ? targets.minSnapshotVersion : undefined;
    if (floor !== undefined && snapshot.group.snapshotVersion < floor) {
        return { kind: 'pending', reason: 'Awaiting the required room snapshot version' };
    }
    if (senderRoster === 'behind') {
        return { kind: 'pending', reason: 'Awaiting the required room roster version' };
    }
    // A copy admitted under such a receipt is never passed on later, and a subtree one also speaks for the peers behind.
    const receipt = resolveALRequestedAckAlgo(input.message);
    if (
        targets?.mode !== 'unicast' && input.ingressHopVerdict === 'judged' && !input.overlay &&
        snapshot.group.acceptedLayoutIdentity &&
        (receipt === 'hop' || receipt === 'subtree')
    ) {
        return { kind: 'pending', reason: 'Awaiting server room relay authority' };
    }
    return undefined;
}

function toAuthorizedRoomAdmission(
    input: RtcRoomSnapshotAdmissionInput,
    authority: RtcRoomAdmissionAuthority,
    snapshot: GroupSnapshot
): RtcRoomSnapshotAdmission {
    const { authorizedSessions, authorizedPeerIds, routingEdges } = authority;
    return {
        kind: 'authorized',
        memberPeerIds: authorizedPeerIds,
        memberSessions: authorizedSessions,
        forwardingPeerIds: routingEdges.acceptedNeighborPeerIds,
        previousForwarding: routingEdges.previous,
        snapshotVersion: snapshot.group.snapshotVersion,
        leaderSessionId: resolveRallarGroupLeaderSessionId(snapshot),
        deliversLocally: resolveALAdmittedRoomAudience(input.message, authorizedPeerIds).includes(input.selfPeerId),
        senderLeftSinceAdmission: authority.senderLeftSinceAdmission
    };
}

/**
 * A session outside the frozen audience still forwards along the tree, but never delivers the message
 * and never counts as one of its logical recipients; its ACK only completes its hop.
 */
function toForwardOnlyHandlingPlan(plan: ALMessageHandlingPlan): ALMessageHandlingPlan {
    return { ...plan, localDelivery: { ...plan.localDelivery, enabled: false, deferred: false } };
}

/** The snapshot's own observability: the room it names, active and unexpired at `nowMs`. */
export function resolveRoomObservationDenial(
    roomRef: GroupRef,
    snapshot: GroupSnapshot,
    nowMs: number
): RtcRoomAuthorityDenial | undefined {
    if (!isSameGroupRef(snapshot.group, roomRef)) {
        return { kind: 'unauthorized', cause: 'authority-rejected', reason: 'Room authority belongs to another scope' };
    }
    if (
        snapshot.group.status !== 'active' ||
        (snapshot.group.expiresAtEpochMs !== null && snapshot.group.expiresAtEpochMs <= nowMs)
    ) {
        return { kind: 'unauthorized', cause: 'authority-rejected', reason: 'Room authority is inactive or expired' };
    }
    return undefined;
}
