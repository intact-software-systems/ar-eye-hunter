import type { ALMessage, ALTargets } from './al-contract.ts';
import { isALFrozenMulticastRecipient } from './al-frozen-multicast-audience.ts';

import type { ALOrderingObservation, ALSeqRange, ALSupersedenceObservation } from './al-runtime.ts';
import { toALSeqRangesText } from './al-seq-range.ts';
import { resolveALMessageExpireAtMs } from './expiry/resolve-al-message-expire-at-ms.ts';

import {
    normalizeALQosPolicy,
    toALDedupKey,
    toDefaultALSemanticKey
} from './normalize-al-qos-policy.ts';
import { resolveALOwnedChildPeerIds, type ALOverlayLayout } from './resolve-al-owned-child-peer-ids.ts';

export {
    AL_DURABILITY_ALGOS,
    DEFAULT_AL_QOS_CAPABILITIES,
    normalizeALQosPolicy
} from './normalize-al-qos-policy.ts';

export interface ALRequestedAlgorithm<TAlgo extends string, TOpts extends object> {
    readonly algo: TAlgo;
    readonly opts?: Readonly<Partial<TOpts>>;
}

export interface ALEffectiveAlgorithm<TAlgo extends string, TOpts extends object> {
    readonly algo: TAlgo;
    readonly opts: Readonly<TOpts>;
}

export type ALDeliveryAlgo = 'best-effort' | 'at-least-once';

export type ALForwardingAlgo = 'target';

export type ALRepairAlgo = 'none' | 'retransmit';

export type ALAckAlgo = 'none' | 'hop' | 'subtree' | 'receiver' | 'leader';

/**
 * What a tracked receipt counts: next hops under `hop` and `subtree`, logical recipients under
 * `receiver`, and the room's leader alone under `leader`. `none` tracks no receipt.
 */
export type ALReceiptMode = Exclude<ALAckAlgo, 'none'>;

export type ALExpiryAlgo = 'ttl-only' | 'expires-at' | 'fresh-until';

export type ALRetryAlgo = 'none' | 'exp-backoff';

export type ALDedupAlgo = 'msg-id' | 'msg-id+sender' | 'semantic-key';

export type ALSupersedenceAlgo = 'none' | 'latest-wins';

export type ALFanoutAlgo = 'all' | 'limit' | 'random-k';

export type ALCongestionAlgo = 'drop-low' | 'defer' | 'reject';

export type ALDurabilityAlgo = 'volatile' | 'local-checkpoint' | 'local-outbox' | 'local-inbox';

export type ALOwnershipAlgo = 'shared' | 'exclusive';

export interface ALForwardingOptions {
    readonly overlayId?: string;
}

export interface ALRepairOptions {
    readonly maxRepairs: number;
}

export interface ALAckOptions {
    readonly timeoutMs: number;
}

export interface ALExpiryOptions {
    readonly ttlHops?: number;
    readonly expiresAtMs?: number;
    readonly maxStalenessMs?: number;
}

export interface ALRetryOptions {
    readonly maxAttempts: number;
}

export interface ALDedupOptions {
    readonly windowMs: number;
    readonly semanticKey?: string;
}

export interface ALSupersedenceOptions {
    /**
     * Scoped to the message's sender: latest-wins compares a message only with its own sender's messages of this key,
     * so two senders naming one key keep two streams, and `replacesMsgId` reaches only the sender's own messages.
     */
    readonly supersedenceKey?: string;
    readonly replacesMsgId?: string;
}

export interface ALFanoutOptions {
    readonly limit?: number;
}

export interface ALCongestionOptions {
    readonly priority: number;
}

export interface ALQosPolicyRequest {
    readonly delivery?: ALRequestedAlgorithm<ALDeliveryAlgo, Record<string, never>>;
    readonly forwarding?: ALRequestedAlgorithm<ALForwardingAlgo, ALForwardingOptions>;
    readonly repair?: ALRequestedAlgorithm<ALRepairAlgo, ALRepairOptions>;
    readonly ack?: ALRequestedAlgorithm<ALAckAlgo, ALAckOptions>;
    readonly expiry?: ALRequestedAlgorithm<ALExpiryAlgo, ALExpiryOptions>;
    readonly retry?: ALRequestedAlgorithm<ALRetryAlgo, ALRetryOptions>;
    readonly dedup?: ALRequestedAlgorithm<ALDedupAlgo, ALDedupOptions>;
    readonly supersedence?: ALRequestedAlgorithm<ALSupersedenceAlgo, ALSupersedenceOptions>;
    readonly fanout?: ALRequestedAlgorithm<ALFanoutAlgo, ALFanoutOptions>;
    readonly congestion?: ALRequestedAlgorithm<ALCongestionAlgo, ALCongestionOptions>;
    readonly durability?: ALRequestedAlgorithm<ALDurabilityAlgo, Record<string, never>>;
    readonly ownership?: ALRequestedAlgorithm<ALOwnershipAlgo, Record<string, never>>;
}

export interface ALQosEffectivePolicy {
    readonly delivery: ALEffectiveAlgorithm<ALDeliveryAlgo, Record<string, never>>;
    readonly forwarding: ALEffectiveAlgorithm<ALForwardingAlgo, ALForwardingOptions>;
    readonly repair: ALEffectiveAlgorithm<ALRepairAlgo, ALRepairOptions>;
    readonly ack: ALEffectiveAlgorithm<ALAckAlgo, ALAckOptions>;
    readonly expiry: ALEffectiveAlgorithm<ALExpiryAlgo, ALExpiryOptions>;
    readonly retry: ALEffectiveAlgorithm<ALRetryAlgo, ALRetryOptions>;
    readonly dedup: ALEffectiveAlgorithm<ALDedupAlgo, ALDedupOptions>;
    readonly supersedence: ALEffectiveAlgorithm<ALSupersedenceAlgo, ALSupersedenceOptions>;
    readonly fanout: ALEffectiveAlgorithm<ALFanoutAlgo, ALFanoutOptions>;
    readonly congestion: ALEffectiveAlgorithm<ALCongestionAlgo, ALCongestionOptions>;
    readonly durability: ALEffectiveAlgorithm<ALDurabilityAlgo, Record<string, never>>;
    readonly ownership: ALEffectiveAlgorithm<ALOwnershipAlgo, Record<string, never>>;
}

export interface ALQosNormalizationNote {
    readonly aspect: keyof ALQosEffectivePolicy;
    readonly kind: 'defaulted' | 'downgraded' | 'upgraded' | 'clamped';
    readonly reason: string;
    readonly requested?: string;
    readonly effective?: string;
}

export interface ALQosCapabilities {
    readonly supportedDelivery: readonly ALDeliveryAlgo[];
    readonly supportedForwarding: readonly ALForwardingAlgo[];
    readonly supportedRepair: readonly ALRepairAlgo[];
    readonly supportedAck: readonly ALAckAlgo[];
    readonly supportedExpiry: readonly ALExpiryAlgo[];
    readonly supportedRetry: readonly ALRetryAlgo[];
    readonly supportedDedup: readonly ALDedupAlgo[];
    readonly supportedSupersedence: readonly ALSupersedenceAlgo[];
    readonly supportedFanout: readonly ALFanoutAlgo[];
    readonly supportedCongestion: readonly ALCongestionAlgo[];
    readonly supportedDurability: readonly ALDurabilityAlgo[];
    readonly supportedOwnership: readonly ALOwnershipAlgo[];
    readonly maxTtlHops: number;
    readonly maxFanout: number;
    readonly maxRetryAttempts: number;
    readonly maxAckTimeoutMs: number;
    readonly maxDedupWindowMs: number;
}

export interface ALQosAuthorization {
    readonly allowedOwnerships?: readonly ALOwnershipAlgo[];
    readonly allowedRepairs?: readonly ALRepairAlgo[];
    readonly maxDurability?: ALDurabilityAlgo;
}

export interface ALQosNormalizationInput {
    readonly request?: ALQosPolicyRequest;
    readonly defaults?: Partial<ALQosEffectivePolicy>;
    readonly capabilities?: Partial<ALQosCapabilities>;
    readonly authorization?: ALQosAuthorization;
    readonly live?: {
        readonly overloaded?: boolean;
        /** The carrier's channel cannot take the send now (D184); absent when the carrier read no channel. */
        readonly backpressured?: boolean;
        readonly connectedNeighborCount?: number;
        readonly hasAlternateRoute?: boolean;
    };
}

export type ALQosMessageDirection = 'inbound' | 'outbound';

export interface ALQosMessageContext {
    readonly direction: ALQosMessageDirection;
    readonly selfPeerId?: string;
    readonly fromPeerId?: string;
    readonly connectedPeerIds?: readonly string[];
    readonly groupMemberPeerIds?: readonly string[];
    readonly overlayNeighborPeerIds?: readonly string[];
    readonly overloaded?: boolean;
    /** The carrier's channel cannot take the send now (D184); absent when the carrier read no channel. */
    readonly backpressured?: boolean;
}

export interface ALQosInputProvider {
    readonly defaultsForMessage?: (
        msg: ALMessage,
        context: ALQosMessageContext
    ) => Partial<ALQosEffectivePolicy> | undefined;
    readonly capabilitiesForMessage?: (
        msg: ALMessage,
        context: ALQosMessageContext
    ) => Partial<ALQosCapabilities> | undefined;
    readonly authorizationForMessage?: (
        msg: ALMessage,
        context: ALQosMessageContext
    ) => ALQosAuthorization | undefined;
    readonly liveForMessage?: (
        msg: ALMessage,
        context: ALQosMessageContext
    ) => ALQosNormalizationInput['live'] | undefined;
}

export interface ALQosNormalizationResult {
    readonly requested: ALQosPolicyRequest;
    readonly effective: ALQosEffectivePolicy;
    /** The capability set the policy was normalized against; admission judges ack support by it. */
    readonly capabilities: ALQosCapabilities;
    readonly notes: readonly ALQosNormalizationNote[];
    readonly unmetRequirements: readonly string[];
}

export interface ALMessagePlanningObservations {
    readonly nowMs: number;
    readonly dedupSeen?: boolean;
    /** The session holding a live claim on the message's resource key; present only where an admission read one. */
    readonly claimHolderPeerId?: string;
    readonly orderingObservation?: ALOrderingObservation;
    readonly supersedenceObservation?: ALSupersedenceObservation;
}

export interface ALMessagePlanningContext extends ALMessagePlanningObservations {
    readonly selfPeerId: string;
    /** A carrier-verified additional unicast recipient; never a transport, forwarding or receipt identity. */
    readonly authenticatedRecipientId?: string;
    readonly fromPeerId?: string;
    readonly connectedPeerIds?: readonly string[];
    /**
     * The layout's children an RTC copy, relayed or own, is planned to while their channel is still closed; the session
     * sends it once the channel opens. Absent for every other plan, and always on the WS carrier.
     */
    readonly awaitedChildPeerIds?: readonly string[];
    readonly groupMemberPeerIds?: readonly string[];
    readonly overlayNeighborPeerIds?: readonly string[];
    /** The accepted layout's whole adjacency; absent when the carrier holds no accepted layout. */
    readonly overlayNextHopsBySessionId?: Readonly<Record<string, readonly string[]>>;
    /**
     * The layout the accepted one replaced, only for the first half of the overlap its receivers admit; absent
     * otherwise, and always on the WS carrier.
     */
    readonly previousOverlayLayout?: ALOverlayLayout;
    readonly overloaded?: boolean;
    /** The carrier's channel cannot take the send now (D184); absent when the carrier read no channel. */
    readonly backpressured?: boolean;
}

export type ALCongestionRuntimeAction = 'none' | 'drop-low' | 'defer' | 'reject';

/** Which live input the congestion policy answers: the session's own volatile bound, or its carrier's channel (D185). */
export type ALCongestionCause = 'overloaded' | 'backpressured';

/** Why handling stopped. Consumers branch on this code; `dropReason` is the human-readable detail. */
export type ALMessageDropReasonCode =
    | 'unmet-requirements'
    | 'duplicate'
    | 'superseded'
    | 'ordering-rejected'
    | 'expired'
    | 'resync-required'
    | 'overloaded'
    | 'congested'
    | 'not-yet-in-sync'
    | 'unauthorized'
    | 'membership-fenced'
    | 'held-by-other';

export const AL_MESSAGE_DROP_REASON_CODES: readonly ALMessageDropReasonCode[] = Object.freeze([
    'unmet-requirements',
    'duplicate',
    'superseded',
    'ordering-rejected',
    'expired',
    'resync-required',
    'overloaded',
    'congested',
    'not-yet-in-sync',
    'unauthorized',
    'membership-fenced',
    'held-by-other'
]);

/**
 * Every NACK reason an inbound plan names: `planNack`'s, the RTC room and publication refusals', and the two that place
 * the receiver outside the audience, `not-subscribed` and `before-entry`.
 */
export type ALInboundNackPlanReason =
    | 'resync-required'
    | 'gap'
    | 'expired'
    | 'overloaded'
    | 'held-by-other'
    | 'not-yet-in-sync'
    | 'membership-fenced'
    | 'unauthorized'
    | 'not-subscribed'
    | 'before-entry';

export interface ALMessageHandlingPlan {
    readonly requested: ALQosPolicyRequest;
    readonly effective: ALQosEffectivePolicy;
    readonly notes: readonly ALQosNormalizationNote[];
    readonly unmetRequirements: readonly string[];
    readonly dedupKey: string;
    readonly dropReason: string | undefined;
    readonly dropReasonCode: ALMessageDropReasonCode | undefined;
    readonly localDelivery: {
        readonly enabled: boolean;
        readonly persist: boolean;
        readonly deferred: boolean;
        readonly reason?: string;
    };
    readonly forwarding: {
        readonly enabled: boolean;
        readonly nextHopPeerIds: readonly string[];
        readonly persist: boolean;
    };
    readonly ack: {
        readonly enabled: boolean;
        readonly algo: ALAckAlgo;
        readonly toPeerId?: string;
        readonly deferred: boolean;
    };
    readonly nack: {
        readonly enabled: boolean;
        readonly toPeerId?: string;
        readonly reason?: ALInboundNackPlanReason;
        readonly missingRanges: readonly ALSeqRange[];
    };
    readonly repair: {
        readonly enabled: boolean;
        readonly algo: ALRepairAlgo;
        readonly reason?: string;
    };
    readonly supersedence: {
        readonly enabled: boolean;
        readonly algo: ALSupersedenceAlgo;
        readonly key?: string;
        readonly replacesMsgId?: string;
        readonly status: ALSupersedenceObservation['status'];
        readonly latestMsgId?: string;
    };
    readonly congestion: {
        readonly overloaded: boolean;
        readonly action: ALCongestionRuntimeAction;
        readonly priority: number;
        /** The input the action answers, `overloaded` when both hold (D185); `undefined` exactly when the action is `none`. */
        readonly cause: ALCongestionCause | undefined;
    };
    readonly ownership: {
        readonly algo: ALOwnershipAlgo;
        readonly exclusive: boolean;
    };
    readonly orderingRuntime: ALOrderingObservation;
}

interface ALMessageHandlingDecision {
    readonly result: ALQosNormalizationResult;
    readonly dedupKey: string;
    readonly orderingRuntime: ALOrderingObservation;
    readonly supersedenceRuntime: ALSupersedenceObservation;
    readonly congestion: ALMessageHandlingPlan['congestion'];
}

interface ALMessageDeliveryDecision {
    readonly localDelivery: ALMessageHandlingPlan['localDelivery'];
    readonly forwarding: ALMessageHandlingPlan['forwarding'];
}

interface ALMessageDrop {
    readonly reason: string;
    readonly code: ALMessageDropReasonCode;
}

interface ALMessageDeliveryPolicy {
    readonly decision: ALMessageHandlingDecision;
    readonly drop: ALMessageDrop | undefined;
}

interface ALMessageRejection {
    readonly orderingRuntime: ALOrderingObservation;
    readonly drop: ALMessageDrop | undefined;
    /** Whether the message's frozen audience names this peer. */
    readonly frozenRecipient: boolean;
}

const LOW_PRIORITY_OVERLOAD_THRESHOLD = 0;

export function resolveALQosNormalizationInput(
    msg: ALMessage,
    context: ALQosMessageContext,
    provider?: ALQosInputProvider
): ALQosNormalizationInput {
    return {
        defaults: provider?.defaultsForMessage?.(msg, context),
        capabilities: provider?.capabilitiesForMessage?.(msg, context),
        authorization: provider?.authorizationForMessage?.(msg, context),
        live: provider?.liveForMessage?.(msg, context)
    };
}

export function planALMessageHandling(
    msg: ALMessage,
    context: ALMessagePlanningContext,
    input: ALQosNormalizationInput = {}
): ALMessageHandlingPlan {
    const decision = computeMessageHandlingDecision(msg, context, input);
    const { result, dedupKey, orderingRuntime, supersedenceRuntime, congestion } = decision;
    const drop = resolveMessageDrop(msg, context, decision);
    const delivery = computeMessageDelivery(msg, context, { decision, drop });
    const missesOwnedChild = !delivery.forwarding.enabled && resolveALOwnedChildPeerIds(msg, context).length > 0;
    return {
        requested: result.requested,
        effective: result.effective,
        notes: result.notes,
        unmetRequirements: result.unmetRequirements,
        dedupKey,
        dropReason: drop?.reason,
        dropReasonCode: drop?.code,
        ...delivery,
        ack: planAck(result.effective, context, delivery),
        nack: planNack(result.effective, context, {
            orderingRuntime,
            drop,
            frozenRecipient: isALFrozenMulticastRecipient(msg.targets, context.selfPeerId)
        }),
        repair: drop
            ? { enabled: false, algo: 'none' }
            : planRepair(result.effective, msg.targets, missesOwnedChild),
        supersedence: {
            enabled: result.effective.supersedence.algo !== 'none',
            algo: result.effective.supersedence.algo,
            key: resolveSupersedenceKey(msg, result.effective),
            replacesMsgId: result.effective.supersedence.opts.replacesMsgId,
            status: supersedenceRuntime.status,
            latestMsgId: supersedenceRuntime.latestMsgId
        },
        congestion,
        ownership: planOwnership(result.effective),
        orderingRuntime
    };
}

export function shouldPersistInbox(effective: ALQosEffectivePolicy): boolean {
    return effective.durability.algo === 'local-inbox';
}

/**
 * Which store pair of a runtime a lane runs over: the IndexedDB pair (`durable`), the session's memory
 * pair (`volatile`), or a memory pair whose rows a checkpoint copies to IndexedDB (`checkpoint`). A lane
 * names it on every diagnostic it states, so a reader of storage timings can keep them apart; the WS
 * server's single-lane runtime is always `durable`.
 */
export type ALStoreDurability = 'volatile' | 'checkpoint' | 'durable';

const AL_OUTBOUND_STORE_DURABILITY: Readonly<Record<ALDurabilityAlgo, ALStoreDurability>> = {
    volatile: 'volatile',
    'local-checkpoint': 'checkpoint',
    'local-outbox': 'durable',
    'local-inbox': 'durable'
};

/** The sender's store lane for a durability: memory, memory checkpointed to browser storage, or browser storage. */
export function resolveALOutboundStoreDurability(durability: ALDurabilityAlgo): ALStoreDurability {
    return AL_OUTBOUND_STORE_DURABILITY[durability];
}

/**
 * An admission that may wait for a route instead of being refused for lacking one: a message that
 * retries or is kept beyond the volatile lane. The WS server's recipient resolution and the RTC
 * missing-channel check read it.
 */
export function shouldAwaitALRoute(effective: ALQosEffectivePolicy): boolean {
    return effective.durability.algo !== 'volatile' || effective.retry.algo !== 'none';
}

export function resolveSupersedenceKey(
    msg: ALMessage,
    effective: ALQosEffectivePolicy
): string | undefined {
    if (effective.supersedence.algo === 'none') {
        return undefined;
    }

    return effective.supersedence.opts.supersedenceKey ?? toDefaultALSemanticKey(msg);
}

function computeMessageHandlingDecision(
    msg: ALMessage,
    context: ALMessagePlanningContext,
    input: ALQosNormalizationInput
): ALMessageHandlingDecision {
    const neighborCount = context.overlayNeighborPeerIds?.length ?? 0;
    const overloaded = context.overloaded ?? input.live?.overloaded ?? false;
    const backpressured = context.backpressured ?? input.live?.backpressured ?? false;
    const result = normalizeALQosPolicy(msg, {
        ...input,
        live: { overloaded, backpressured, connectedNeighborCount: neighborCount, hasAlternateRoute: neighborCount > 1 }
    });
    return {
        result,
        dedupKey: toALDedupKey(msg, result.effective),
        supersedenceRuntime: context.supersedenceObservation ?? { status: 'untracked' },
        orderingRuntime: context.orderingObservation ?? { status: 'untracked', missingRanges: [], releasableSeqs: [] },
        congestion: planCongestion(result.effective, resolveCongestionCause(overloaded, backpressured))
    };
}

function resolveMessageDrop(
    msg: ALMessage,
    context: ALMessagePlanningContext,
    decision: ALMessageHandlingDecision
): ALMessageDrop | undefined {
    const { result, dedupKey, supersedenceRuntime, orderingRuntime, congestion } = decision;
    if (result.unmetRequirements.length > 0) {
        return {
            code: 'unmet-requirements',
            reason: `Unmet requirements: ${result.unmetRequirements.join(', ')}`
        };
    }
    if (context.dedupSeen) {
        return { code: 'duplicate', reason: `Duplicate message for dedup key ${dedupKey}` };
    }
    if (isHeldByOtherSession(result.effective, context)) {
        return { code: 'held-by-other', reason: 'Exclusive resource is held by another session' };
    }
    if (supersedenceRuntime.status === 'superseded') {
        return {
            code: 'superseded',
            reason: `Message superseded by ${supersedenceRuntime.latestMsgId ?? 'a newer message'}`
        };
    }
    if (orderingRuntime.status === 'duplicate' || orderingRuntime.status === 'stale') {
        return {
            code: 'ordering-rejected',
            reason: `Ordering runtime rejected message as ${orderingRuntime.status}`
        };
    }
    if (isExpired(msg, result.effective, context.nowMs)) {
        return { code: 'expired', reason: 'Message expired or is too stale' };
    }
    if (orderingRuntime.status === 'resync-required') {
        return { code: 'resync-required', reason: 'resync-required' };
    }
    return resolveCongestionDrop(congestion);
}

/** `reject` drops every message and `drop-low` the lowest priority; the drop names its cause (D185). */
function resolveCongestionDrop(congestion: ALMessageHandlingPlan['congestion']): ALMessageDrop | undefined {
    const dropped = congestion.action === 'reject' ||
        (congestion.action === 'drop-low' && congestion.priority <= LOW_PRIORITY_OVERLOAD_THRESHOLD);
    if (!dropped) {
        return undefined;
    }
    if (congestion.cause === 'backpressured') {
        return { code: 'congested', reason: 'Carrier backpressure dropped the send' };
    }
    return congestion.action === 'reject'
        ? { code: 'overloaded', reason: 'Node overloaded and congestion policy rejects handling' }
        : { code: 'overloaded', reason: 'Node overloaded and congestion policy drops low-priority message' };
}

function isHeldByOtherSession(effective: ALQosEffectivePolicy, context: ALMessagePlanningContext): boolean {
    return effective.ownership.algo === 'exclusive' && context.claimHolderPeerId !== undefined &&
        context.claimHolderPeerId !== context.fromPeerId;
}

function computeMessageDelivery(
    msg: ALMessage,
    context: ALMessagePlanningContext,
    policy: ALMessageDeliveryPolicy
): ALMessageDeliveryDecision {
    const dropped = policy.drop !== undefined;
    const decision = policy.decision;
    const isRecipient = isLogicalRecipient(msg.targets, context);
    const deferred = !dropped && isRecipient && decision.orderingRuntime.status === 'gap';
    const nextHopPeerIds = dropped ? [] : resolveNextHopPeerIds(msg, decision.result.effective, context);
    return {
        localDelivery: {
            enabled: !dropped && !deferred && isRecipient,
            persist: !dropped && shouldPersistInbox(decision.result.effective),
            deferred,
            reason: deferred
                ? `Waiting for missing seqs ${toALSeqRangesText(decision.orderingRuntime.missingRanges)}`
                : undefined
        },
        forwarding: {
            enabled: nextHopPeerIds.length > 0,
            nextHopPeerIds,
            persist: !dropped &&
                resolveALOutboundStoreDurability(decision.result.effective.durability.algo) !== 'volatile'
        }
    };
}

function planAck(
    effective: ALQosEffectivePolicy,
    context: ALMessagePlanningContext,
    delivery: ALMessageDeliveryDecision
): ALMessageHandlingPlan['ack'] {
    if (effective.ack.algo === 'none') {
        return {
            enabled: false,
            algo: 'none',
            deferred: false
        };
    }

    if (!context.fromPeerId) {
        return {
            enabled: false,
            algo: effective.ack.algo,
            deferred: effective.ack.algo !== 'hop' && delivery.forwarding.enabled
        };
    }

    return {
        enabled: delivery.localDelivery.enabled || delivery.forwarding.enabled,
        algo: effective.ack.algo,
        toPeerId: context.fromPeerId,
        deferred: effective.ack.algo !== 'hop' && delivery.forwarding.enabled
    };
}

function planNack(
    effective: ALQosEffectivePolicy,
    context: ALMessagePlanningContext,
    rejection: ALMessageRejection
): ALMessageHandlingPlan['nack'] {
    const { orderingRuntime, drop } = rejection;
    if (!context.fromPeerId) {
        return {
            enabled: false,
            missingRanges: []
        };
    }

    if (drop?.code === 'resync-required') {
        return { enabled: true, toPeerId: context.fromPeerId, reason: 'resync-required', missingRanges: [] };
    }

    // A recorded frozen copy below the position the recipient entered its track at is one it was never owed; a copy
    // no authority recorded speaks for no entry, so its stale drop states nothing.
    if (
        drop?.code === 'ordering-rejected' && orderingRuntime.status === 'stale' && rejection.frozenRecipient &&
        orderingRuntime.priorSeq !== undefined
    ) {
        return { enabled: true, toPeerId: context.fromPeerId, reason: 'before-entry', missingRanges: [] };
    }

    if (!drop && orderingRuntime.status === 'gap' && effective.repair.algo !== 'none') {
        return {
            enabled: true,
            toPeerId: context.fromPeerId,
            reason: 'gap',
            missingRanges: orderingRuntime.missingRanges
        };
    }

    if (drop?.code === 'expired' || drop?.code === 'overloaded' || drop?.code === 'held-by-other') {
        return {
            enabled: true,
            toPeerId: context.fromPeerId,
            reason: drop.code,
            missingRanges: []
        };
    }

    return {
        enabled: false,
        missingRanges: []
    };
}

/** A peer asks its sender to retransmit only when it owns a child it could not reach (R-S2c-ii-9). */
function planRepair(
    effective: ALQosEffectivePolicy,
    targets: ALTargets | undefined,
    missesOwnedChild: boolean
): ALMessageHandlingPlan['repair'] {
    if (effective.repair.algo === 'none' || !missesOwnedChild) {
        return { enabled: false, algo: effective.repair.algo };
    }
    return {
        enabled: true,
        algo: effective.repair.algo,
        reason: targets?.mode === 'unicast'
            ? 'No immediate next hop resolved for unicast message'
            : 'No downstream forwarding candidates resolved for group message'
    };
}

/** The session's own bound comes first: when it and the carrier's backpressure both hold, the cause is `overloaded`. */
function resolveCongestionCause(overloaded: boolean, backpressured: boolean): ALCongestionCause | undefined {
    if (overloaded) {
        return 'overloaded';
    }
    return backpressured ? 'backpressured' : undefined;
}

function planCongestion(
    effective: ALQosEffectivePolicy,
    cause: ALCongestionCause | undefined
): ALMessageHandlingPlan['congestion'] {
    const { algo, opts: { priority } } = effective.congestion;
    const overloaded = cause === 'overloaded';
    if (cause === undefined) {
        return { overloaded, action: 'none', priority, cause };
    }
    switch (algo) {
        case 'reject':
            return { overloaded, action: 'reject', priority, cause };
        case 'defer':
            return { overloaded, action: 'defer', priority, cause };
        default:
            return { overloaded, action: 'drop-low', priority, cause };
    }
}

function planOwnership(
    effective: ALQosEffectivePolicy
): ALMessageHandlingPlan['ownership'] {
    return {
        algo: effective.ownership.algo,
        exclusive: effective.ownership.algo === 'exclusive'
    };
}

function resolveNextHopPeerIds(
    msg: ALMessage,
    effective: ALQosEffectivePolicy,
    context: ALMessagePlanningContext
): readonly string[] {
    const connectedPeerIds = new Set(context.connectedPeerIds ?? []);
    const awaitedPeerIds = context.awaitedChildPeerIds ?? [];
    const reachablePeerIds = resolveALOwnedChildPeerIds(msg, context).filter((peerId) =>
        connectedPeerIds.has(peerId) || awaitedPeerIds.includes(peerId) ||
        connectedPeerIds.size === 0 && awaitedPeerIds.length === 0
    );
    return msg.targets?.mode === 'unicast'
        ? reachablePeerIds
        : applyFanoutSelection(
            {
                msgId: msg.id.msgId,
                peerIds: reachablePeerIds,
                acceptedPeerIds: new Set(context.overlayNeighborPeerIds)
            },
            effective
        );
}

/**
 * The ready and awaited children one copy may go to: the accepted layout's first, then a replaced layout's during the
 * first half of the overlap.
 */
interface ALFanoutCandidates {
    readonly msgId: string;
    readonly peerIds: readonly string[];
    readonly acceptedPeerIds: ReadonlySet<string>;
}

function applyFanoutSelection(candidates: ALFanoutCandidates, effective: ALQosEffectivePolicy): readonly string[] {
    const { msgId, peerIds, acceptedPeerIds } = candidates;
    const limit = effective.fanout.opts.limit ?? peerIds.length;
    switch (effective.fanout.algo) {
        case 'all':
            return peerIds;
        case 'limit':
            return peerIds.slice(0, limit);
        case 'random-k':
            return [...peerIds]
                .sort((left, right) =>
                    Number(!acceptedPeerIds.has(left)) - Number(!acceptedPeerIds.has(right)) ||
                    stableRank(`${msgId}:${left}`) - stableRank(`${msgId}:${right}`)
                )
                .slice(0, limit);
    }
}

function isLogicalRecipient(
    targets: ALTargets | undefined,
    context: ALMessagePlanningContext
): boolean {
    if (!targets) {
        return true;
    }

    const { selfPeerId, authenticatedRecipientId, groupMemberPeerIds } = context;
    switch (targets.mode) {
        case 'unicast':
            return targets.toPeerId === selfPeerId || targets.toPeerId === authenticatedRecipientId;
        case 'multicast':
            return !groupMemberPeerIds?.length || groupMemberPeerIds.includes(selfPeerId);
        case 'broadcast':
            return !targets.exceptPeerIds?.includes(selfPeerId) &&
                (targets.recipientPeerIds === undefined || targets.recipientPeerIds.includes(selfPeerId));
    }
}

function isExpired(
    msg: ALMessage,
    effective: ALQosEffectivePolicy,
    nowMs: number
): boolean {
    const expiresAtMs = resolveALMessageExpireAtMs(msg, effective);
    return expiresAtMs !== undefined && nowMs >= expiresAtMs;
}

/** The same rank for one message and peer on every plan, and no lasting preference among a message's peers. */
function stableRank(input: string): number {
    let value = 0;

    for (let i = 0; i < input.length; i += 1) {
        value = (value * 31 + input.charCodeAt(i)) >>> 0;
    }

    return toMixedBits(value);
}

/**
 * MurmurHash3's 32-bit finalizer. The sum above moves two ids that differ in one character by one fixed amount in every
 * message, so without it one of them outranks the other nearly always.
 */
function toMixedBits(value: number): number {
    const high = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
    const low = Math.imul(high ^ (high >>> 13), 0xc2b2ae35);
    return (low ^ (low >>> 16)) >>> 0;
}
