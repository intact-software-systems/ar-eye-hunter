import type { ClientPrincipalRef } from '../api/client-types.ts';
import { toCanonicalGroupRef, type GroupRef } from '../api/group-types.ts';
import type { SignatureProof } from '../signature/signature-proof.ts';
import type { ALQosPolicyRequest } from './al-policy.ts';
import { newALMessageId, toALMessageIdRandomPart } from './message-id/al-message-id.ts';
import { toALPrincipalBroadcastTargets } from './read-al-principal-broadcast-target.ts';
import { toALPayloadResource } from './to-al-payload-resource.ts';

// -------------------------------------------------------
// 1) Message identity
// -------------------------------------------------------

/** The one envelope version this build stamps and accepts; a decoder refuses any other as `unsupported`. */
export const AL_MESSAGE_ENVELOPE_VERSION = 4 as const;

export interface ALMessageId {
    readonly v: typeof AL_MESSAGE_ENVELOPE_VERSION;
    readonly msgId: string; // a UUID and the sender (`newALMessageId`), for dedup/idempotency
    readonly ts: number; // sender timestamp (epoch ms)
    readonly senderId: string; // stable sender identity (clientId / principalId / nodeId)
    readonly sessionId?: string; // reconnect/session tracing
    readonly traceId: string; // the operation it belongs to; the builder takes its random part when none is named
    readonly resendsMsgId?: string; // the sender's own earlier message this one brings to recipients still missing it
}

// -------------------------------------------------------
// 2) Routing / application classification
// -------------------------------------------------------

export interface ALRoute {
    readonly topicId: string; // subscription/routing domain
    readonly resourceId: string; // optional domain entity id
    readonly contextId: string; // room/client/world/application scope
}

/** A route before its message is built: without a `resourceId`, the message names its own random part. */
export interface ALEventRoute {
    readonly topicId: string;
    readonly resourceId?: string;
    readonly contextId: string;
}

// -------------------------------------------------------
// 3) Logical destination
// -------------------------------------------------------

export type ALTargets =
    | Readonly<{
        mode: 'unicast';
        toPeerId: string;
        /** The room the unicast is addressed in: its room's authority admits it and the room's router delivers it (D53). */
        groupRef?: GroupRef;
    }>
    | Readonly<{
        mode: 'multicast';
        groupRef: GroupRef;
        minSnapshotVersion?: number;
        /** The sender's cached room roster; absent when it held no room snapshot, and a receiver applies no roster floor. */
        rosterVersion?: number;
        /**
         * The logical audience the origin froze at admission, with the room snapshot version it was read
         * at; both or neither. Absent means not yet frozen: the carrier that admits the message freezes it.
         */
        recipientPeerIds?: readonly string[];
        snapshotVersion?: number;
        /**
         * Present only on a frozen audience: its origin froze it as a publication on a topic its page grants. The
         * proof signs it, so a receiver whose snapshot does not yet grant the topic still judges the frame as granted.
         */
        granted?: true;
    }>
    | Readonly<{
        mode: 'broadcast';
        scope: 'room' | 'world' | 'all' | 'principal';
        groupRef?: GroupRef;
        /** Scope 'principal': the principal's live sessions in the room `groupRef` names. */
        principalRef?: ClientPrincipalRef;
        exceptPeerIds?: readonly string[];
        minSnapshotVersion?: number;
        /** The sender's cached room roster; absent when it held no room snapshot, and a receiver applies no roster floor. */
        rosterVersion?: number;
        /**
         * The sender's fixed audience inside the room, or the audience a server captured for replayable work;
         * never wider than the room.
         */
        recipientPeerIds?: readonly string[];
    }>;

// -------------------------------------------------------
// 4) Forwarding hints for overlay routing
// -------------------------------------------------------

export interface ALForwarding {
    readonly nextHopPeerIds?: readonly string[]; // immediate next hops, not final logical recipients
    readonly overlayId?: string; // optional overlay/topology identifier
    readonly fanoutLimit?: number; // optional forwarding fanout hint
}

// -------------------------------------------------------
// 5) Constraints
// -------------------------------------------------------

export interface ALConstraints {
    readonly ttlHops?: number; // remaining hops; decremented by forwarders
    readonly expiresAtMs?: number; // wall-clock expiry; drop if now >= expiresAtMs
}

// -------------------------------------------------------
// 6) Ordering
// -------------------------------------------------------

export interface ALOrdering {
    readonly orderingKey?: string; // e.g. groupId or senderId or roomId
    readonly epoch?: number; // ordering track epoch
    readonly seq?: number; // monotonic within orderingKey + sender or server ordering
    /**
     * Recipient -> the last sequence the authority that froze this copy's audience previously sent it on the track,
     * `0` for none. Lists only a recipient whose prior is neither `seq - 1` nor at or past `seq`, so a first frame's
     * record is `{}`; a receiver reads an omitted prior as `seq - 1`. Present, possibly empty, on every tracked
     * frozen-audience room multicast an authority recorded; absent when no authority recorded this copy.
     */
    readonly priorSeqByRecipient?: Readonly<Record<string, number>>;
    /**
     * Recipient -> the last sequence below `seq` the origin sent it on the track over RTC, which the WS server cannot
     * know of; for a WS-carried sequence the server's own position speaks. Unfiltered: a recipient it does not list is
     * one the origin says nothing about, not one last sent `seq - 1`. Present only on a browser origin's WS-leg
     * envelope, as its word to the WS server, which never forwards it.
     */
    readonly originPriorSeqByRecipient?: Readonly<Record<string, number>>;
    /**
     * The highest sequence of the track below this one that the origin admitted over WS and the server may still be
     * waiting for, `0` for none: the WS server orders only that carrier's sequences. A WS sequence the server's receipt
     * answered for, or one the origin can no longer write again, is not named, so a server that lost the track never
     * asks for it. Present only on a browser origin's WS-leg envelope; the server never forwards it.
     */
    readonly carrierPriorSeq?: number;
    /**
     * The origin asks the WS server for the dequeue's audience report of this sequence (`ordering-report`), so the
     * origin's other carrier learns which recipients the WS leg was sent to. Only beside the origin's word above; the
     * server never forwards it.
     */
    readonly reportAudience?: true;
}

// -------------------------------------------------------
// 7) Delivery semantics
// -------------------------------------------------------

export type ALAckMode = 'none' | 'receiver' | 'all-logical-recipients' | 'group-leader';

/**
 * What the sender asks of the delivery. `fast` goes from the sender through the WS server straight to its recipients: it
 * is stored nowhere, tried once and may get lost, and the topic's policy must allow it (D1425).
 */
export type ALReliability = 'fast' | 'best-effort' | 'at-least-once';

export interface ALDelivery {
    readonly ownership?: 'shared' | 'exclusive'; // pubsub vs queue-like semantics
    readonly reliability: ALReliability;
    readonly ack: ALAckMode;
}

// -------------------------------------------------------
// 8) Actions / correlation
// -------------------------------------------------------

export interface ALActions {
    readonly corrId?: string; // correlation id for request/reply
    readonly replyToMsgId?: string; // message id this replies to
}

// -------------------------------------------------------
// 9) Payload
// -------------------------------------------------------

export interface ALPayload {
    readonly typeId: string; // schema/message type used for TS mapping/decoding
    readonly contentType?: 'application/json';
    readonly resource: string; // JSON string; keeps wire format explicit
}

// -------------------------------------------------------
// 10) Optional diagnostics
// -------------------------------------------------------

export interface ALDiagnostics {
    readonly visitedPeerIds?: readonly string[]; // optional, bounded; mainly diagnostic
}

// -------------------------------------------------------
// 11) Optional provenance
// -------------------------------------------------------

export interface ALAudit {
    readonly createdBy?: string;
    readonly createdTs?: number;
}

// -------------------------------------------------------
// 12) The wire message
// -------------------------------------------------------

export interface ALMessage {
    readonly id: ALMessageId;
    readonly route: ALRoute;

    readonly targets?: ALTargets;
    readonly forwarding?: ALForwarding;
    readonly constraints?: ALConstraints;
    readonly ordering?: ALOrdering;

    readonly delivery?: ALDelivery;
    readonly actions?: ALActions;
    readonly qos?: ALQosPolicyRequest;

    readonly payload: ALPayload;

    readonly audit?: ALAudit;
    readonly diagnostics?: ALDiagnostics;
    /** The publisher's signature over the signed fields; absent on a members frame, which no grant restricts. */
    readonly proof?: SignatureProof;
}

// -------------------------------------------------------
// 13) Builders
// -------------------------------------------------------

interface ALMessageBuilderOptions {
    readonly qos?: ALQosPolicyRequest;
    readonly ttlMs?: number;
    readonly actions?: ALActions;
    readonly traceId?: string;
}

interface ALTargetedMessageBuilderOptions extends ALMessageBuilderOptions {
    readonly reliability?: ALReliability;
    readonly ack?: ALAckMode;
    readonly ownership?: 'shared' | 'exclusive';
}

interface ALUnicastMessageBuilderOptions extends ALTargetedMessageBuilderOptions {
    readonly groupRef?: GroupRef;
}

interface ALRoomMessageBuilderOptions extends ALTargetedMessageBuilderOptions {
    readonly minSnapshotVersion?: number;
    readonly rosterVersion?: number;
    readonly ttlHops?: number;
}

interface ALMulticastMessageBuilderOptions extends ALRoomMessageBuilderOptions {
    readonly seq?: number;
    readonly orderingKey?: string;
    readonly nextHopPeerIds?: readonly string[];
    readonly overlayId?: string;
    readonly fanoutLimit?: number;
}

export interface ALBroadcastMessageBuilderOptions extends ALRoomMessageBuilderOptions {
    readonly exceptPeerIds?: readonly string[];
    /** A sequence left out is minted by the WS server's outbound for its own publication. */
    readonly ordering?: Readonly<{ orderingKey: string; epoch?: number; seq?: number; }>;
}

interface ALScopedBroadcastMessageBuilderOptions extends ALBroadcastMessageBuilderOptions {
    readonly groupRef?: GroupRef;
    /** Room scope only: every recipient belongs to the same room. */
    readonly recipientPeerIds?: readonly string[];
}

export function newALRoute(
    topicId: string,
    contextId: string,
    resourceId: string
): ALRoute {
    return {
        topicId,
        resourceId,
        contextId
    };
}

export function newALEventRoute(
    topicId: string,
    contextId: string,
    resourceId?: string
): ALEventRoute {
    return {
        topicId,
        resourceId,
        contextId
    };
}

interface ALMessageBuilderInput<T, Options extends ALMessageBuilderOptions = ALMessageBuilderOptions> {
    readonly senderId: string;
    readonly createdAtEpochMs: number;
    /**
     * Where `ttlMs` starts; absent when the creator knows its time exactly, and it then starts at creation. A creator
     * with a clock window dates a message at its earliest time, but every judge of a deadline uses its latest one.
     */
    readonly ttlStartsAtEpochMs?: number;
    readonly route: ALEventRoute;
    readonly typeId: string;
    readonly resource: T;
    readonly options?: Options;
}

/**
 * A trace or resource the caller does not name is the random part of the message's own id. It is as unique as a random id of
 * its own, and compression leaves little of a repeated id.
 */
export function newALUntargetedMessage<T>(
    { senderId, createdAtEpochMs, ttlStartsAtEpochMs, route, typeId, resource, options }: ALMessageBuilderInput<T>
): ALMessage {
    const expiresAtMs = options?.ttlMs !== undefined
        ? (ttlStartsAtEpochMs ?? createdAtEpochMs) + options.ttlMs
        : undefined;
    const msgId = newALMessageId(senderId);
    const randomPart = toALMessageIdRandomPart(msgId);

    return {
        id: {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId,
            ts: createdAtEpochMs,
            senderId,
            traceId: options?.traceId ?? randomPart
        },
        route: newALRoute(route.topicId, route.contextId, route.resourceId ?? randomPart),
        constraints: expiresAtMs !== undefined
            ? { expiresAtMs }
            : undefined,
        qos: options?.qos,
        ...(options?.actions === undefined ? {} : { actions: options.actions }),
        payload: {
            typeId,
            contentType: 'application/json',
            resource: toALPayloadResource(resource)
        },
        audit: {
            createdBy: senderId,
            createdTs: createdAtEpochMs
        }
    };
}

export function newALUnicastMessage<T>(
    input: ALMessageBuilderInput<T, ALUnicastMessageBuilderOptions> & Readonly<{ toPeerId: string; }>
): ALMessage {
    const { toPeerId, options } = input;
    return {
        ...newALUntargetedMessage(input),
        targets: options?.groupRef === undefined
            ? { mode: 'unicast', toPeerId }
            : { mode: 'unicast', toPeerId, groupRef: toCanonicalGroupRef(options.groupRef) },
        ...(options?.reliability === undefined && options?.ack === undefined
            ? {}
            : {
                delivery: {
                    ownership: options?.ownership,
                    reliability: options?.reliability ?? 'best-effort',
                    ack: options?.ack ?? 'none'
                }
            })
    };
}

export function newALMulticastMessage<T>(
    input: ALMessageBuilderInput<T, ALMulticastMessageBuilderOptions> & Readonly<{ groupRef: GroupRef; }>
): ALMessage {
    const { groupRef, options } = input;
    const untargeted = newALUntargetedMessage(input);
    const expiresAtMs = untargeted.constraints?.expiresAtMs;
    const targetGroupRef = toCanonicalGroupRef(groupRef);

    return {
        ...untargeted,
        targets: {
            mode: 'multicast',
            groupRef: targetGroupRef,
            minSnapshotVersion: options?.minSnapshotVersion,
            rosterVersion: options?.rosterVersion
        },
        forwarding: options?.nextHopPeerIds !== undefined ||
                options?.overlayId !== undefined ||
                options?.fanoutLimit !== undefined
            ? {
                nextHopPeerIds: options?.nextHopPeerIds,
                overlayId: options?.overlayId,
                fanoutLimit: options?.fanoutLimit
            }
            : undefined,
        constraints: options?.ttlHops !== undefined || expiresAtMs !== undefined
            ? {
                ttlHops: options?.ttlHops,
                expiresAtMs
            }
            : undefined,
        ordering: options?.seq !== undefined || options?.orderingKey !== undefined
            ? {
                orderingKey: options?.orderingKey ?? toALGroupTargetKey(targetGroupRef),
                seq: options?.seq
            }
            : undefined,
        delivery: {
            ownership: options?.ownership,
            reliability: options?.reliability ?? 'best-effort',
            ack: options?.ack ?? 'none'
        }
    };
}

export function toALGroupTargetKey(group: string | GroupRef): string {
    if (typeof group === 'string') {
        return group;
    }

    return JSON.stringify([
        group.applicationId,
        group.workspaceId ?? '',
        group.groupId
    ]);
}

/**
 * Whether a message addresses a room audience by its own shape — a `room.`
 * topic, a multicast, a unicast that names its room, or a room or principal broadcast that names its room. Room-scoped delivery is
 * owned by the topic router behind its room authorizer; transports must not
 * relay these on their own, or the authorization is bypassed.
 */
export function isRoomScopedALMessage(message: ALMessage): boolean {
    const targets = message.targets;
    return message.route.topicId.startsWith('room.') ||
        targets?.mode === 'multicast' ||
        (targets?.mode === 'unicast' && targets.groupRef !== undefined) ||
        (targets?.mode === 'broadcast' &&
            (targets.scope === 'room' || (targets.scope === 'principal' && targets.groupRef !== undefined)));
}

export function readALTargetGroupRef(message: Pick<ALMessage, 'targets'>): GroupRef | undefined {
    const targets = message.targets;
    if (targets?.mode === 'unicast') {
        return targets.groupRef === undefined ? undefined : toCanonicalGroupRef(targets.groupRef);
    }
    if (targets?.mode === 'multicast') {
        return toCanonicalGroupRef(targets.groupRef);
    }

    if (
        targets?.mode === 'broadcast' &&
        (targets.scope === 'room' || targets.scope === 'principal') &&
        targets.groupRef !== undefined
    ) {
        return toCanonicalGroupRef(targets.groupRef);
    }

    return undefined;
}

export function newALBroadcastMessage<T>(
    input:
        & ALMessageBuilderInput<T, ALScopedBroadcastMessageBuilderOptions>
        & Readonly<{ scope: 'room' | 'world' | 'all'; }>
): ALMessage {
    const { scope, options } = input;
    const groupRef = scope === 'room' && options?.groupRef !== undefined
        ? toCanonicalGroupRef(options.groupRef)
        : undefined;
    const untargeted = newALUntargetedMessage(input);
    const expiresAtMs = untargeted.constraints?.expiresAtMs;

    return {
        ...untargeted,
        targets: {
            mode: 'broadcast',
            scope,
            groupRef,
            exceptPeerIds: options?.exceptPeerIds,
            minSnapshotVersion: options?.minSnapshotVersion,
            rosterVersion: options?.rosterVersion,
            recipientPeerIds: options?.recipientPeerIds
        },
        constraints: options?.ttlHops !== undefined || expiresAtMs !== undefined
            ? {
                ttlHops: options?.ttlHops,
                expiresAtMs
            }
            : undefined,
        ordering: options?.ordering !== undefined
            ? {
                orderingKey: options.ordering.orderingKey,
                epoch: options.ordering.epoch,
                seq: options.ordering.seq
            }
            : undefined,
        delivery: {
            ownership: options?.ownership,
            reliability: options?.reliability ?? 'best-effort',
            ack: options?.ack ?? 'none'
        }
    };
}

export interface ALPrincipalBroadcastTarget {
    readonly groupRef: GroupRef;
    readonly principalRef: ClientPrincipalRef;
}

/** A broadcast to the principal's live sessions in one room: room-bounded, so both carriers resolve it from the room. */
export function newALPrincipalBroadcastMessage<T>(
    input:
        & ALMessageBuilderInput<T, ALBroadcastMessageBuilderOptions>
        & Readonly<{ target: ALPrincipalBroadcastTarget; }>
): ALMessage {
    const { target, options } = input;
    const roomBroadcast = newALBroadcastMessage({ ...input, scope: 'room' });
    return { ...roomBroadcast, targets: toALPrincipalBroadcastTargets(target, options) };
}
