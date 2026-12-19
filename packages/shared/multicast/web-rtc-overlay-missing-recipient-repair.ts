import type { ALMessage } from '../al-contracts/al-contract.ts';
import {
    resolveALFrozenMulticastAudience,
    type ALFrozenMulticastAudience
} from '../al-contracts/al-frozen-multicast-audience.ts';
import type { ALAckAlgo } from '../al-contracts/al-policy.ts';
import {
    isEveryALRecipientPlaced,
    resolveALChildPeerIdsTowardRecipients,
    toALSubtreePeerIds,
    type ALOverlayAdjacency
} from '../al-contracts/resolve-al-owned-child-peer-ids.ts';
import { isALLogicalReceiptMode } from '../al-contracts/validate-al-ack-support.ts';
import type { ALInboundMessageRuntime } from '../alm/inbound/al-inbound-message-runtime.ts';
import type {
    ALOutboundAckTrackingPlan,
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime,
    ALOutboundRepairRequest
} from '../alm/outbound/al-outbound-message-runtime.ts';
import {
    toALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '../alm/outbound/al-outbound-transport-message.ts';
import type { OverlayTree } from '../alm/outbound/transition-al-outbound-pending-ack.ts';
import {
    toRtcCopyReach,
    type RtcCopyReach,
    type ToRtcServedRecipientPeerIdsInput
} from './dispatch-plan/to-rtc-served-recipient-peer-ids.ts';
import type { RtcSignedPublicationCarrier } from './publication/rtc-signed-publication-carrier.ts';
import type { RtcInboundRoutes } from './resolve-rtc-upstream-peer-id.ts';
import { toRtcTransportVisitedPeerIds } from './to-rtc-transport-visited-peer-ids.ts';

export interface OverlayRepairPlan {
    readonly nextHopPeerIds: readonly string[];
}

export interface ComputeMissingRecipientRepairInput {
    readonly frozen: readonly string[];
    readonly confirmed: readonly string[];
    readonly tree: OverlayTree;
    readonly refusedHopPeerIds: readonly string[];
    /** Absent when the origin holds no accepted layout to route by. */
    readonly adjacency: ALOverlayAdjacency | undefined;
}

export interface PlanRtcFailedPeerRepairInput {
    readonly msg: ALMessage;
    readonly request: ALOutboundRepairRequest;
    readonly selfPeerId: string;
    /** Absent when the origin holds no accepted layout to route by. */
    readonly adjacency: ALOverlayAdjacency | undefined;
    /** The layouts in force the retried copies are routed over. */
    readonly layouts: ToRtcServedRecipientPeerIdsInput['layouts'];
    readonly planOutgoingMessage: (msg: ALMessage) => ALOutboundDispatchPlan<ALOutboundTransportMessage>;
    /**
     * Whether a missing recipient, or the hop a re-routed retry addresses, may still get a copy: a target refused here is
     * skipped, never replaced.
     */
    readonly isRepairTargetAdmitted: RtcSignedPublicationCarrier.RepairTargetAdmission;
}

export interface ToRtcTargetedRepairCopyInput {
    readonly dispatch: ALOutboundDispatchPlan<ALOutboundTransportMessage>;
    readonly msg: ALMessage;
    readonly peerId: string;
    readonly selfPeerId: string;
    /** What the copy to the peer reaches over each layout in force. */
    readonly reach: RtcCopyReach;
}

interface ToRtcResentCopyInput {
    /** A copy of `dispatch`, addressed to one of `sentHopPeerIds`. */
    readonly copy: ALOutboundTransportMessage;
    readonly msg: ALMessage;
    readonly selfPeerId: string;
    readonly dispatch: ALOutboundDispatchPlan<ALOutboundTransportMessage>;
    readonly sentHopPeerIds: ReadonlySet<string>;
    /** What the copy reaches over each layout in force. */
    readonly reach: RtcCopyReach;
}

interface RtcMissingRecipientRepairInput {
    readonly msg: ALMessage;
    readonly selfPeerId: string;
    readonly layouts: ToRtcServedRecipientPeerIdsInput['layouts'];
    readonly outgoing: ALOutboundDispatchPlan<ALOutboundTransportMessage>;
    readonly ackTracking: ALOutboundAckTrackingPlan;
    readonly request: ALOutboundRepairRequest;
    readonly frozen: ALFrozenMulticastAudience;
    readonly adjacency: ALOverlayAdjacency | undefined;
    readonly isRepairTargetAdmitted: RtcSignedPublicationCarrier.RepairTargetAdmission;
}

/**
 * The next hops a retry still owes (D25): a missing recipient that is a direct hop, and every hop whose
 * subtree has not completed, since a missing recipient may sit behind it. A completed hop gets a copy only for a
 * missing recipient no owing hop reaches: its answer re-forwards the child ACKs it stored (D587). A refused hop
 * never gets a copy, so nothing routes through it.
 * A next hop outside the frozen audience reads complete once its own terminal ACK arrives: it confirms no expected
 * recipient, but the origin admits it into the ACK history for the hop view. Until then, over an accepted layout such
 * a hop gets a copy only while its subtree holds a missing recipient; without one every retry resends to it, and the
 * receipt retry budget alone bounds how often.
 */
export function computeMissingRecipientRepair(input: ComputeMissingRecipientRepairInput): OverlayRepairPlan {
    const confirmed = new Set(input.confirmed);
    const missing = new Set(input.frozen.filter((peerId) => !confirmed.has(peerId)));
    if (missing.size === 0) {
        return { nextHopPeerIds: [] };
    }
    const refused = new Set(input.refusedHopPeerIds);
    const completed = new Set(input.tree.completedHopPeerIds);
    const open = input.tree.nextHopPeerIds.filter((peerId) => !refused.has(peerId));
    const owing = open.filter((peerId) => missing.has(peerId) || !completed.has(peerId));
    const owingHops = resolveALChildPeerIdsTowardRecipients(owing, input.adjacency, [...missing]);
    const stranded = [...missing].filter((peerId) => !isReachedThroughAny(owingHops, input.adjacency, peerId));
    const otherOpenHops = open.filter((peerId) => !owingHops.includes(peerId));
    return {
        nextHopPeerIds: stranded.length === 0
            ? owingHops
            : [...owingHops, ...resolveALChildPeerIdsTowardRecipients(otherOpenHops, input.adjacency, stranded)]
    };
}

function isReachedThroughAny(
    hopPeerIds: readonly string[],
    adjacency: ALOverlayAdjacency | undefined,
    recipientPeerId: string
): boolean {
    return adjacency !== undefined && isEveryALRecipientPlaced(adjacency, [recipientPeerId])
        ? hopPeerIds.some((peerId) => toALSubtreePeerIds(peerId, adjacency).has(recipientPeerId))
        : hopPeerIds.length > 0;
}

/**
 * The retry for the peers a receipt failed. The origin of a frozen `receiver` multicast retries only the
 * missing recipients it still admits as repair targets, through the tree over the current room; every other
 * retry re-plans around the failed hops through an alternate parent, and sends only to the hops it admits.
 */
export function planRtcFailedPeerRepair(
    input: PlanRtcFailedPeerRepairInput
): ALOutboundDispatchPlan<ALOutboundTransportMessage> | undefined {
    const frozen = resolveALFrozenMulticastAudience(input.msg.targets);
    const outgoing = input.request.trigger === 'ack-timeout' && frozen !== undefined &&
            input.msg.id.senderId === input.selfPeerId
        ? input.planOutgoingMessage(input.msg)
        : undefined;
    return outgoing?.ackTracking !== undefined && isALLogicalReceiptMode(outgoing.ackTracking.mode) &&
            frozen !== undefined
        ? toMissingRecipientRepairPlan({
            msg: input.msg,
            selfPeerId: input.selfPeerId,
            layouts: input.layouts,
            outgoing,
            ackTracking: outgoing.ackTracking,
            request: input.request,
            frozen,
            adjacency: input.adjacency,
            isRepairTargetAdmitted: input.isRepairTargetAdmitted
        })
        : planRtcAlternateParentRepair(input);
}

/** A retried copy a relay still owes: the forwarding plan narrowed to the child hops its row waits on. */
export function toRtcRetriedCopyRetransmission(
    copy: ALInboundMessageRuntime.RetriedCopy,
    forwarding: ALOutboundDispatchPlan<ALOutboundTransportMessage> | undefined
): ALOutboundMessageRuntime.Retransmission<ALOutboundTransportMessage> {
    const plan = toRtcRelayForwardRetryPlan(copy.msg, forwarding, copy.toPeerIds);
    return { msg: plan.msg, plan, attemptIdentity: copy.attemptIdentity };
}

/** What a relay's forward retry reads from its lane. */
export interface RtcRelayForwardLane {
    readonly connectionService: { readonly input: { readonly sessionId: string; }; };
    verifyPublicationProof(msg: ALMessage): Promise<boolean>;
    toInboundRoutes(): RtcInboundRoutes;
}

/**
 * A relay's forward: its own peer, and the retry its receipt schedule re-sends a forwarded copy through, planned from
 * the copy's upstream peer as the relay forward retry of a retried copy is; undefined when no upstream resolves now.
 */
export function createRtcRelayForward(
    lane: RtcRelayForwardLane,
    planForwarding: (
        msg: ALMessage,
        fromPeerId: string
    ) => ALOutboundDispatchPlan<ALOutboundTransportMessage> | undefined
): ALOutboundMessageRuntime.RelayForward<ALOutboundTransportMessage> {
    return {
        peerId: lane.connectionService.input.sessionId,
        planRetry: async (msg, toPeerIds) => {
            await lane.verifyPublicationProof(msg);
            const upstreamPeerId = lane.toInboundRoutes().readUpstreamPeerId(msg);
            return upstreamPeerId === undefined
                ? undefined
                : toRtcRelayForwardRetryPlan(msg, planForwarding(msg, upstreamPeerId), toPeerIds);
        }
    };
}

/**
 * The relay forward retry's plan: the forwarding plan of a copy the relay forwarded, narrowed to the child hops
 * `toPeerIds` it still owes; a `no-route` drop when nothing forwards the copy now.
 */
function toRtcRelayForwardRetryPlan(
    msg: ALMessage,
    forwarding: ALOutboundDispatchPlan<ALOutboundTransportMessage> | undefined,
    toPeerIds: readonly string[]
): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
    const owed = new Set(toPeerIds);
    return forwarding === undefined
        ? {
            dropReason: `No RTC forwarding route for the retried copy of ${msg.id.msgId}`,
            dropReasonCode: 'no-route',
            lane: 'volatile',
            msg,
            preparedMessages: []
        }
        : { ...forwarding, ...toRtcCopiesAddressedToAny(forwarding, owed) };
}

/**
 * The copy a targeted repair resends to one peer: the copy the repaired dispatch addresses to it, restamped as the one
 * copy sent (`toRtcResentCopy`). A peer the dispatch no longer addresses gets a copy that names only the sender and
 * itself.
 */
export function toRtcTargetedRepairCopy(input: ToRtcTargetedRepairCopyInput): ALOutboundTransportMessage {
    const { msg, peerId, selfPeerId } = input;
    const planned = input.dispatch.preparedMessages.find((prepared) => isAddressedToAny(prepared, new Set([peerId])));
    if (planned !== undefined) {
        return toRtcResentCopy({
            copy: planned,
            msg,
            selfPeerId,
            dispatch: input.dispatch,
            sentHopPeerIds: new Set([peerId]),
            reach: input.reach
        });
    }
    return toALOutboundTransportMessage({
        ...msg,
        forwarding: { ...msg.forwarding, nextHopPeerIds: [peerId] },
        diagnostics: {
            ...msg.diagnostics,
            visitedPeerIds: toRtcTransportVisitedPeerIds({
                visitedPeerIds: msg.diagnostics?.visitedPeerIds,
                selfPeerId,
                nextHopPeerIds: [peerId]
            })
        }
    });
}

function toMissingRecipientRepairPlan(
    input: RtcMissingRecipientRepairInput
): ALOutboundDispatchPlan<ALOutboundTransportMessage> | undefined {
    const { outgoing, request, frozen } = input;
    if (outgoing.dropReason) {
        return outgoing;
    }
    // A failed peer of a logical receipt is a recipient the receipt expects, judged as a target of its own: only a hop
    // receipt reads the recipients a copy serves.
    const failed = new Set(
        request.failedPeerIds.filter((peerId) =>
            input.isRepairTargetAdmitted(peerId, input.ackTracking.mode, undefined)
        )
    );
    const repair = computeMissingRecipientRepair({
        frozen: frozen.recipientPeerIds,
        confirmed: frozen.recipientPeerIds.filter((peerId) => !failed.has(peerId)),
        tree: {
            nextHopPeerIds: toDispatchHopPeerIds(outgoing),
            completedHopPeerIds: request.completedHopPeerIds
        },
        refusedHopPeerIds: request.refusedPeerIds,
        adjacency: input.adjacency
    });
    const copies = toRtcResentCopiesAddressedToAny(input, new Set(repair.nextHopPeerIds));
    return copies.preparedMessages.length === 0 ? undefined : {
        ...outgoing,
        ...copies,
        ackTracking: { ...input.ackTracking, expectedPeerIdsUpdate: 'replace' },
        repairTracking: request.repair
    };
}

/**
 * The retry's copies addressed to one of `peerIds`, each restamped as resent beside those alone (`toRtcResentCopy`), with
 * the recipients its hop's subtree serves, read from the same reach.
 */
function toRtcResentCopiesAddressedToAny(
    input: RtcMissingRecipientRepairInput,
    peerIds: ReadonlySet<string>
): Pick<ALOutboundDispatchPlan<ALOutboundTransportMessage>, 'preparedMessages' | 'servedRecipientPeerIds'> {
    const { outgoing, msg, selfPeerId, layouts } = input;
    const resent = outgoing.preparedMessages.flatMap((copy) => {
        const nextHopPeerId = copy.forwarding?.nextHopPeerIds?.[0];
        if (nextHopPeerId === undefined || !peerIds.has(nextHopPeerId)) {
            return [];
        }
        const reach = toRtcCopyReach({ msg, selfPeerId, nextHopPeerId, layouts });
        const resentCopy = toRtcResentCopy({
            copy,
            msg,
            selfPeerId,
            dispatch: outgoing,
            sentHopPeerIds: peerIds,
            reach
        });
        return [{ copy: resentCopy, served: reach.servedRecipientPeerIds ?? [] }];
    });
    return {
        preparedMessages: resent.map((entry) => entry.copy),
        servedRecipientPeerIds: resent.map((entry) => entry.served)
    };
}

/**
 * A copy of `dispatch` resent when only the hops `sentHopPeerIds` get one. Of a frozen multicast, a hop of the dispatch
 * sent none that the copy's hop alone carries it on to in a layout in force is left unvisited, so the copy can reach the
 * recipients it states it serves (D1118); every other hop of the dispatch stays visited, so the copy's hop never owns it
 * (R-S2c-ii-8). A copy that states no served recipients, or whose reach no layout proves, is resent as planned.
 */
function toRtcResentCopy(input: ToRtcResentCopyInput): ALOutboundTransportMessage {
    const { carriedPeerIds, servedRecipientPeerIds } = input.reach;
    if (servedRecipientPeerIds === undefined || carriedPeerIds === undefined) {
        return input.copy;
    }
    const visitedHopPeerIds = toDispatchHopPeerIds(input.dispatch).filter((hopPeerId) =>
        input.sentHopPeerIds.has(hopPeerId) || !carriedPeerIds.has(hopPeerId)
    );
    return {
        ...input.copy,
        diagnostics: {
            ...input.copy.diagnostics,
            visitedPeerIds: toRtcTransportVisitedPeerIds({
                visitedPeerIds: input.msg.diagnostics?.visitedPeerIds,
                selfPeerId: input.selfPeerId,
                nextHopPeerIds: visitedHopPeerIds
            })
        }
    };
}

function toDispatchHopPeerIds(dispatch: ALOutboundDispatchPlan<ALOutboundTransportMessage>): readonly string[] {
    return dispatch.preparedMessages.flatMap((prepared) => prepared.forwarding?.nextHopPeerIds ?? []);
}

/** A plan's copies addressed to one of `peerIds`, each with the recipients the plan states it serves. */
function toRtcCopiesAddressedToAny(
    plan: ALOutboundDispatchPlan<ALOutboundTransportMessage>,
    peerIds: ReadonlySet<string>
): Pick<ALOutboundDispatchPlan<ALOutboundTransportMessage>, 'preparedMessages' | 'servedRecipientPeerIds'> {
    const kept = plan.preparedMessages.flatMap((prepared, index) => isAddressedToAny(prepared, peerIds) ? [index] : []);
    return {
        preparedMessages: kept.map((index) => plan.preparedMessages[index]!),
        servedRecipientPeerIds: plan.servedRecipientPeerIds && kept.map((index) => plan.servedRecipientPeerIds![index]!)
    };
}

function planRtcAlternateParentRepair(
    input: PlanRtcFailedPeerRepairInput
): ALOutboundDispatchPlan<ALOutboundTransportMessage> | undefined {
    const { msg, request } = input;
    if (!msg.targets || msg.targets.mode === 'unicast') {
        return undefined;
    }
    const excludedPeerIds = new Set([
        ...(msg.diagnostics?.visitedPeerIds ?? []),
        ...request.failedPeerIds,
        ...request.refusedPeerIds
    ]);
    const dispatchPlan = input.planOutgoingMessage({
        ...msg,
        diagnostics: { ...msg.diagnostics, visitedPeerIds: [...excludedPeerIds] }
    });
    const retry = toRtcReceiptCopiesAddressedToAny(
        dispatchPlan,
        toAdmittedHopPeerIds(dispatchPlan, input.isRepairTargetAdmitted)
    );
    if (retry.preparedMessages.length === 0) {
        return undefined;
    }
    return {
        ...dispatchPlan,
        ...retry,
        msg,
        ackTracking: retry.ackTracking === undefined
            ? undefined
            : {
                ...retry.ackTracking,
                expectedPeerIdsUpdate: toRtcRetryExpectedPeerIdsUpdate(retry.ackTracking.mode)
            },
        repairTracking: request.repair
    };
}

/**
 * A plan's copies addressed to one of `peerIds`, and its receipt over their hops alone: the hops it sends through, and
 * under `hop` and `subtree` the hops it expects, so the receipt never waits on a hop the plan sends no copy (D1118).
 * Under `receiver` and `leader` the receipt expects logical recipients, which no copy narrows.
 */
function toRtcReceiptCopiesAddressedToAny(
    plan: ALOutboundDispatchPlan<ALOutboundTransportMessage>,
    peerIds: ReadonlySet<string>
): Pick<
    ALOutboundDispatchPlan<ALOutboundTransportMessage>,
    'preparedMessages' | 'servedRecipientPeerIds' | 'ackTracking' | 'receiptNextHopPeerIds'
> {
    const copies = toRtcCopiesAddressedToAny(plan, peerIds);
    const sentHopPeerIds = new Set(
        copies.preparedMessages.flatMap((prepared) => prepared.forwarding?.nextHopPeerIds ?? [])
    );
    const isSentHop = (peerId: string) => sentHopPeerIds.has(peerId);
    const { ackTracking } = plan;
    return {
        ...copies,
        receiptNextHopPeerIds: plan.receiptNextHopPeerIds?.filter(isSentHop),
        ackTracking: ackTracking && {
            ...ackTracking,
            expectedPeerIds: isALLogicalReceiptMode(ackTracking.mode)
                ? ackTracking.expectedPeerIds
                : ackTracking.expectedPeerIds.filter(isSentHop),
            nextHopPeerIds: ackTracking.nextHopPeerIds.filter(isSentHop)
        }
    };
}

/**
 * The hops of a re-routed retry the repair admits, each with the frozen recipients the plan states its copy serves: a
 * re-route that excludes the failed hops can leave the planner no route toward a recipient, and its fallback then
 * addresses every neighbour, a hop whose subtree holds none of the audience included.
 */
function toAdmittedHopPeerIds(
    plan: ALOutboundDispatchPlan<ALOutboundTransportMessage>,
    isRepairTargetAdmitted: RtcSignedPublicationCarrier.RepairTargetAdmission
): ReadonlySet<string> {
    const receiptMode = plan.ackTracking?.mode ?? 'none';
    return new Set(plan.preparedMessages.flatMap((prepared, index) => {
        const hopPeerId = prepared.forwarding?.nextHopPeerIds?.[0];
        return hopPeerId !== undefined &&
                isRepairTargetAdmitted(hopPeerId, receiptMode, plan.servedRecipientPeerIds?.[index])
            ? [hopPeerId]
            : [];
    }));
}

/**
 * A `subtree` retry, re-routed or targeted, adds its new hops and never drops an unfinished one: a new hop
 * answers only for its own part, so its completion cannot stand in for the subtree of a hop it routed
 * around (R-S2c-ii-14). Every other mode replaces the hops it expects.
 */
export function toRtcRetryExpectedPeerIdsUpdate(mode: ALAckAlgo): 'merge' | 'replace' {
    return mode === 'subtree' ? 'merge' : 'replace';
}

/** A transport copy addresses exactly one next hop. */
function isAddressedToAny(prepared: ALOutboundTransportMessage, peerIds: ReadonlySet<string>): boolean {
    const nextHopPeerId = prepared.forwarding?.nextHopPeerIds?.[0];
    return nextHopPeerId !== undefined && peerIds.has(nextHopPeerId);
}
