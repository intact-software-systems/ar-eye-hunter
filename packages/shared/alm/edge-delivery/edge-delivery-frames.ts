import {
    AL_MESSAGE_ENVELOPE_VERSION,
    type ALAckMode,
    type ALActions,
    type ALDelivery,
    type ALMessage,
    type ALMessageId
} from '../../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../../al-contracts/al-control-type-ids.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../al-contracts/al-message-resource-limits.ts';
import {
    AL_EDGE_CONFIRMATION_TYPE_ID,
    AL_EDGE_COPY_TYPE_ID
} from '../../al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import {
    isALMessageIdOfAnotherSender,
    isPageMadeALMessageId,
    newALMessageId,
    toALMessageIdRandomPart
} from '../../al-contracts/message-id/al-message-id.ts';
import type { GroupRef } from '../../api/group-types.ts';
import type { EdgeReceiverLedger } from './edge-receiver-ledger.ts';
import type { EdgeSenderLedger } from './edge-sender-ledger.ts';
import type { PositionRange } from './position-ranges.ts';

/** The topic of every confirmation: no room grants it, so each member may send one whatever topic it answers for. */
const CONFIRMATION_TOPIC_ID = 'al.edge';
const MAX_STREAM_ID_LENGTH = 64;
const ACK_MODES: readonly ALAckMode[] = ['none', 'receiver', 'all-logical-recipients', 'group-leader'];
const MAX_TYPE_ID_LENGTH = AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters;

/** Where a copy stands in its sender's stream. */
export interface EdgeCopyStamp {
    readonly stream: string;
    readonly position: number;
    readonly lowestOpenPosition: number;
    readonly isResend: boolean;
}

/** What a copy's own envelope does not say of the message in it. */
interface EdgeCopiedMessage {
    readonly msgId: string;
    readonly ts: number;
    readonly typeId: string;
    readonly delivery: ALDelivery;
    readonly actions?: ALActions;
}

/** A copy taken apart: its place, and the message as its sender gave it, under its own id. */
export interface EdgeDecodedCopy {
    readonly stamp: EdgeCopyStamp;
    readonly message: ALMessage;
}

export interface ToEdgeCopyMessageInput {
    /** The room send with its frozen audience. */
    readonly message: ALMessage;
    readonly copy: EdgeSenderLedger.Copy<ALMessage>;
    readonly nowMs: number;
}

export interface ToEdgeConfirmationMessageInput {
    readonly selfSessionId: string;
    readonly groupRef: GroupRef;
    readonly statements: readonly EdgeReceiverLedger.Statement[];
    readonly nowMs: number;
    readonly expiresAtMs: number;
}

/** The frame that carries `message` to the recipients `copy` names: a room multicast of its own that asks for no receipt. */
export function toEdgeCopyMessage({ message, copy, nowMs }: ToEdgeCopyMessageInput): ALMessage {
    const { proof: _proof, diagnostics: _diagnostics, qos: _qos, actions, ordering: _ordering, ...envelope } = message;
    const stamp: EdgeCopyStamp = {
        stream: copy.stream,
        position: copy.position,
        lowestOpenPosition: copy.lowestOpenPosition,
        isResend: copy.number > 1
    };
    const copied: EdgeCopiedMessage = {
        msgId: message.id.msgId,
        ts: message.id.ts,
        typeId: message.payload.typeId,
        delivery: message.delivery ?? { reliability: 'at-least-once', ack: 'receiver' },
        actions
    };
    return {
        ...envelope,
        id: { ...message.id, msgId: newALMessageId(message.id.senderId), ts: nowMs },
        targets: message.targets?.mode === 'multicast'
            ? { ...message.targets, recipientPeerIds: copy.recipients }
            : message.targets,
        delivery: { reliability: 'best-effort', ack: 'none' },
        payload: {
            typeId: AL_EDGE_COPY_TYPE_ID,
            contentType: 'application/json',
            // The message's payload is JSON text already, so the frame adds its own bytes only.
            resource: `{"stamp":${JSON.stringify(stamp)},"message":${
                JSON.stringify(copied)
            },"payload":${message.payload.resource}}`
        }
    };
}

/** One page's statements to the senders it names, in one frame. The publisher's proof signs them as its own word. */
export function toEdgeConfirmationMessage(input: ToEdgeConfirmationMessageInput): ALMessage {
    const { selfSessionId, groupRef, statements, nowMs, expiresAtMs } = input;
    const msgId = newALMessageId(selfSessionId);
    const randomPart = toALMessageIdRandomPart(msgId);
    const id: ALMessageId = {
        v: AL_MESSAGE_ENVELOPE_VERSION,
        msgId,
        ts: nowMs,
        senderId: selfSessionId,
        traceId: randomPart
    };
    return {
        id,
        route: { topicId: CONFIRMATION_TOPIC_ID, resourceId: randomPart, contextId: groupRef.groupId },
        targets: {
            mode: 'broadcast',
            scope: 'room',
            groupRef,
            recipientPeerIds: [...new Set(statements.map(({ senderId }) => senderId))]
        },
        constraints: { expiresAtMs },
        delivery: { reliability: 'best-effort', ack: 'none' },
        payload: {
            typeId: AL_EDGE_CONFIRMATION_TYPE_ID,
            contentType: 'application/json',
            resource: JSON.stringify({ statements: statements.map(toBoundedStatement) })
        }
    };
}

/** Undefined for a frame that no page makes: it is then no message at all. */
export function decodeEdgeCopy(frame: ALMessage): EdgeDecodedCopy | undefined {
    const wire = parseJsonObject(frame.payload.resource);
    if (wire === undefined || !('payload' in wire)) {
        return undefined;
    }
    const { stamp, message, payload } = wire;
    if (!isEdgeCopyStamp(stamp) || !isEdgeCopiedMessage(message, frame.id.senderId)) {
        return undefined;
    }
    const { proof: _proof, diagnostics: _diagnostics, ...envelope } = frame;
    return {
        stamp,
        message: {
            ...envelope,
            id: { ...frame.id, msgId: message.msgId, ts: message.ts },
            delivery: message.delivery,
            ...(message.actions === undefined ? {} : { actions: message.actions }),
            payload: {
                typeId: message.typeId,
                contentType: 'application/json',
                resource: JSON.stringify(payload)
            }
        }
    };
}

/** The statements that speak to `selfSessionId`; none from a frame that no page makes. */
export function decodeEdgeStatements(
    frame: ALMessage,
    selfSessionId: string
): readonly EdgeReceiverLedger.Statement[] {
    const statements = parseJsonObject(frame.payload.resource)?.statements;
    return Array.isArray(statements) && statements.length <= AL_MESSAGE_RESOURCE_LIMITS.collectionEntries &&
            statements.every(isEdgeStatement)
        ? statements.filter(({ senderId }) => senderId === selfSessionId)
        : [];
}

/** A statement holds so many ranges only behind a very bad link; the sender repeats what the left out ones confirmed. */
function toBoundedStatement(statement: EdgeReceiverLedger.Statement): EdgeReceiverLedger.Statement {
    return { ...statement, ranges: statement.ranges.slice(-AL_MESSAGE_RESOURCE_LIMITS.repairRanges) };
}

function parseJsonObject(text: string): Readonly<Record<string, unknown>> | undefined {
    try {
        const value: unknown = JSON.parse(text);
        return isObject(value) ? value : undefined;
    }
    catch {
        return undefined;
    }
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEdgeCopyStamp(value: unknown): value is EdgeCopyStamp {
    return isObject(value) && isStreamId(value.stream) && isPosition(value.position) &&
        isPosition(value.lowestOpenPosition) && value.lowestOpenPosition <= value.position &&
        typeof value.isResend === 'boolean';
}

function isEdgeCopiedMessage(value: unknown, senderId: string): value is EdgeCopiedMessage {
    return isObject(value) && typeof value.msgId === 'string' && isPageMadeALMessageId(value.msgId) &&
        !isALMessageIdOfAnotherSender(value.msgId, senderId) &&
        typeof value.ts === 'number' && Number.isFinite(value.ts) &&
        typeof value.typeId === 'string' && value.typeId.length > 0 && value.typeId.length <= MAX_TYPE_ID_LENGTH &&
        !isALControlTypeId(value.typeId) && isSharedDelivery(value.delivery) &&
        (value.actions === undefined || isActions(value.actions));
}

function isSharedDelivery(value: unknown): value is ALDelivery {
    return isObject(value) && (value.reliability === 'best-effort' || value.reliability === 'at-least-once') &&
        ACK_MODES.some((mode) => mode === value.ack) && (value.ownership === undefined || value.ownership === 'shared');
}

function isActions(value: unknown): value is ALActions {
    return isObject(value) &&
        [value.corrId, value.replyToMsgId].every((id) =>
            id === undefined || (typeof id === 'string' && id.length <= AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters)
        );
}

function isEdgeStatement(value: unknown): value is EdgeReceiverLedger.Statement {
    return isObject(value) && typeof value.senderId === 'string' && isStreamId(value.stream) &&
        isPositionRanges(value.ranges) && typeof value.asks === 'boolean' && isObject(value.latest) &&
        isPosition(value.latest.position) && typeof value.latest.heldMs === 'number' &&
        Number.isFinite(value.latest.heldMs) && value.latest.heldMs >= 0;
}

/** Rising ranges that do not touch. */
function isPositionRanges(value: unknown): value is readonly PositionRange[] {
    if (!Array.isArray(value) || value.length > AL_MESSAGE_RESOURCE_LIMITS.repairRanges) {
        return false;
    }
    let lowestStart = 1;
    return value.every((range: unknown) => {
        if (
            !Array.isArray(range) || range.length !== 2 || !isPosition(range[0]) || !isPosition(range[1]) ||
            range[0] < lowestStart || range[1] < range[0]
        ) {
            return false;
        }
        lowestStart = range[1] + 2;
        return true;
    });
}

function isStreamId(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= MAX_STREAM_ID_LENGTH;
}

function isPosition(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}
