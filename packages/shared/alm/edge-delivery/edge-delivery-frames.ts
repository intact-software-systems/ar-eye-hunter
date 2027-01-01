import {
    AL_MESSAGE_ENVELOPE_VERSION,
    type ALAckMode,
    type ALActions,
    type ALDelivery,
    type ALMessage
} from '../../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../../al-contracts/al-control-type-ids.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../al-contracts/al-message-resource-limits.ts';
import {
    AL_EDGE_CONFIRMATION_TYPE_ID,
    AL_EDGE_COPY_TYPE_ID
} from '../../al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import {
    isPageMadeALMessageId,
    newALMessageId,
    toALMessageIdRandomPart
} from '../../al-contracts/message-id/al-message-id.ts';
import type { GroupRef } from '../../api/group-types.ts';
import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import type { EdgeReceiverLedger } from './edge-receiver-ledger.ts';
import type { EdgeSenderLedger } from './edge-sender-ledger.ts';
import type { JsonObject, JsonValue } from './edge-wire-json.ts';
import type { PositionRange } from './position-ranges.ts';

/** The topic of every confirmation: no room grants it, so each member may send one whatever topic it answers for. */
const CONFIRMATION_TOPIC_ID = 'al.edge';
/** The same in every confirmation, so joined ones need not repeat it. Nothing traces a confirmation by itself. */
const CONFIRMATION_TRACE_ID = 'al-edge';
const MAX_STREAM_ID_LENGTH = 64;
/** A UUID, the random part of an id a page made. */
const MESSAGE_ID_LENGTH = 36;
const ACK_MODES: readonly ALAckMode[] = ['none', 'receiver', 'all-logical-recipients', 'group-leader'];
const MAX_TYPE_ID_LENGTH = AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters;

/** Where a copy stands in its sender's stream. */
export interface EdgeCopyStamp {
    readonly stream: string;
    readonly position: number;
    readonly lowestOpenPosition: number;
    readonly isResend: boolean;
}

/**
 * What a copy carries in `payload.resource`. The rest of the message, its sender, time, trace, route, deadline and room,
 * is that of the copy's own envelope. Most of a large room's traffic is these two frames, so they name little.
 */
interface EdgeCopyWire {
    /** The stream, the position, the lowest open position, and 1 for a copy that goes again. */
    readonly at: readonly [stream: string, position: number, lowestOpenPosition: number, isResend: 0 | 1];
    /** The random part of the message's id, which names the sender beside it. */
    readonly id: string;
    readonly type: string;
    /** Absent for the delivery that a notification channel asks for. */
    readonly delivery?: ALDelivery;
    readonly actions?: ALActions;
}

/** The message's own payload, which the frame carries as it is beside the rest of the wire. */
interface EdgeCopiedPayload {
    readonly payload: JsonValue;
}

/** A statement on the wire: the sender answered, its stream, the ranges, the last arrival with its hold, and 1 for an ask. */
type EdgeStatementWire = readonly [
    senderId: string,
    stream: string,
    ranges: readonly PositionRange[],
    latestPosition: number,
    heldMs: number,
    asks: 0 | 1
];

const DEFAULT_DELIVERY: ALDelivery = { reliability: 'at-least-once', ack: 'all-logical-recipients' };

/** A copy taken apart: its place, and the message as its sender gave it, under its own id. */
export interface EdgeDecodedCopy {
    readonly stamp: EdgeCopyStamp;
    readonly message: ALMessage;
}

export interface ToEdgeCopyMessageInput {
    /** The room send with its frozen audience. */
    readonly message: ALMessage;
    readonly copy: EdgeSenderLedger.Copy<ALMessage>;
}

export interface ToEdgeConfirmationMessageInput {
    readonly selfSessionId: string;
    readonly groupRef: GroupRef;
    readonly statements: readonly EdgeReceiverLedger.Statement[];
    readonly nowMs: number;
    readonly expiresAtMs: number;
}

/** The frame that carries `message` to the recipients `copy` names: a room multicast of its own that asks for no receipt. */
export function toEdgeCopyMessage({ message, copy }: ToEdgeCopyMessageInput): ALMessage {
    const { proof: _proof, diagnostics: _diagnostics, qos, actions, ordering: _ordering, ...envelope } = message;
    const wire: EdgeCopyWire = {
        at: [copy.stream, copy.position, copy.lowestOpenPosition, copy.number > 1 ? 1 : 0],
        id: toALMessageIdRandomPart(message.id.msgId),
        type: message.payload.typeId,
        delivery: toStatedDelivery(message.delivery),
        actions
    };
    return {
        ...envelope,
        // How a full channel treats the message holds for its copies; the rest of its policy is for its two ends.
        ...(qos?.congestion === undefined ? {} : { qos: { congestion: qos.congestion } }),
        id: { ...message.id, msgId: copy.frameId },
        targets: message.targets?.mode === 'multicast'
            ? { ...message.targets, recipientPeerIds: copy.recipients }
            : message.targets,
        delivery: { reliability: 'best-effort', ack: 'none' },
        payload: {
            typeId: AL_EDGE_COPY_TYPE_ID,
            // The message's payload is JSON text already, so the frame adds its own bytes only.
            resource: `${JSON.stringify(wire).slice(0, -1)},"payload":${message.payload.resource}}`
        }
    };
}

/** Undefined for the default. Only shared messages travel so, and that is not said. */
function toStatedDelivery(delivery: ALDelivery | undefined): ALDelivery | undefined {
    const { reliability, ack } = delivery ?? DEFAULT_DELIVERY;
    return reliability === DEFAULT_DELIVERY.reliability && ack === DEFAULT_DELIVERY.ack
        ? undefined
        : { reliability, ack };
}

/** One page's statements in as many frames as carry them, so that no sender's fill the frame of another's. */
export function toEdgeConfirmationMessages(input: ToEdgeConfirmationMessageInput): readonly ALMessage[] {
    const { collectionEntries, payloadBytes } = AL_MESSAGE_RESOURCE_LIMITS;
    const frames: EdgeReceiverLedger.Statement[][] = [];
    let bytes = 0;
    for (const statement of input.statements) {
        // With the comma after it, or the bracket.
        const addedBytes = computeUtf8ByteLength(JSON.stringify(toStatementWire(statement))) + 1;
        const last = frames.at(-1);
        if (last === undefined || last.length >= collectionEntries || bytes + addedBytes > payloadBytes) {
            frames.push([statement]);
            bytes = 1 + addedBytes;
        }
        else {
            last.push(statement);
            bytes += addedBytes;
        }
    }
    return frames.map((statements) => toEdgeConfirmationMessage({ ...input, statements }));
}

/** One page's statements to the senders it names, in one frame. The publisher's proof signs them as its own word. */
export function toEdgeConfirmationMessage(input: ToEdgeConfirmationMessageInput): ALMessage {
    const { selfSessionId, groupRef, statements, nowMs, expiresAtMs } = input;
    return {
        id: {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: newALMessageId(selfSessionId),
            ts: nowMs,
            senderId: selfSessionId,
            traceId: CONFIRMATION_TRACE_ID
        },
        route: { topicId: CONFIRMATION_TOPIC_ID, resourceId: CONFIRMATION_TOPIC_ID, contextId: groupRef.groupId },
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
            resource: JSON.stringify(statements.map(toStatementWire))
        }
    };
}

/** Undefined for a frame that no page makes: it is then no message at all. */
export function decodeEdgeCopy(frame: ALMessage): EdgeDecodedCopy | undefined {
    const wire = parseJson(frame.payload.resource);
    if (!isEdgeCopyWire(wire)) {
        return undefined;
    }
    const { proof: _proof, diagnostics: _diagnostics, ...envelope } = frame;
    const [stream, position, lowestOpenPosition, isResend] = wire.at;
    return {
        stamp: { stream, position, lowestOpenPosition, isResend: isResend === 1 },
        message: {
            ...envelope,
            id: { ...frame.id, msgId: `${wire.id}.${frame.id.senderId}` },
            delivery: wire.delivery ?? DEFAULT_DELIVERY,
            ...(wire.actions === undefined ? {} : { actions: wire.actions }),
            payload: {
                typeId: wire.type,
                contentType: 'application/json',
                resource: JSON.stringify(wire.payload)
            }
        }
    };
}

/** The statements that speak to `selfSessionId`; none from a frame that no page makes. */
export function decodeEdgeStatements(
    frame: ALMessage,
    selfSessionId: string
): readonly EdgeReceiverLedger.Statement[] {
    const statements = parseJson(frame.payload.resource);
    return Array.isArray(statements) && statements.length <= AL_MESSAGE_RESOURCE_LIMITS.collectionEntries &&
            statements.every(isStatementWire)
        ? statements.filter(([senderId]) => senderId === selfSessionId).map(toStatement)
        : [];
}

function toStatementWire(statement: EdgeReceiverLedger.Statement): EdgeStatementWire {
    const { senderId, stream, ranges, latest, asks } = statement;
    return [senderId, stream, ranges, latest.position, latest.heldMs, asks ? 1 : 0];
}

function toStatement(wire: EdgeStatementWire): EdgeReceiverLedger.Statement {
    const [senderId, stream, ranges, latestPosition, heldMs, asks] = wire;
    return { senderId, stream, ranges, latest: { position: latestPosition, heldMs }, asks: asks === 1 };
}

function parseJson(text: string): JsonValue | undefined {
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
}

function isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEdgeCopyWire(value: unknown): value is EdgeCopyWire & EdgeCopiedPayload {
    return isObject(value) && 'payload' in value && isCopyPlace(value.at) &&
        typeof value.id === 'string' && value.id.length === MESSAGE_ID_LENGTH && isPageMadeALMessageId(value.id) &&
        typeof value.type === 'string' && value.type.length > 0 && value.type.length <= MAX_TYPE_ID_LENGTH &&
        !isALControlTypeId(value.type) &&
        (value.delivery === undefined || isSharedDelivery(value.delivery)) &&
        (value.actions === undefined || isActions(value.actions));
}

function isCopyPlace(value: unknown): value is EdgeCopyWire['at'] {
    return Array.isArray(value) && value.length === 4 && isStreamId(value[0]) && isPosition(value[1]) &&
        isPosition(value[2]) && value[2] <= value[1] && isFlag(value[3]);
}

function isSharedDelivery(value: unknown): value is ALDelivery {
    return isObject(value) && (value.reliability === 'best-effort' || value.reliability === 'at-least-once') &&
        ACK_MODES.some((mode) => mode === value.ack) && value.ownership === undefined;
}

function isActions(value: unknown): value is ALActions {
    return isObject(value) &&
        [value.corrId, value.replyToMsgId].every((id) =>
            id === undefined || (typeof id === 'string' && id.length <= AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters)
        );
}

function isStatementWire(value: unknown): value is EdgeStatementWire {
    return Array.isArray(value) && value.length === 6 && typeof value[0] === 'string' && isStreamId(value[1]) &&
        isPositionRanges(value[2]) && isPosition(value[3]) &&
        typeof value[4] === 'number' && Number.isFinite(value[4]) && value[4] >= 0 && isFlag(value[5]);
}

function isFlag(value: unknown): value is 0 | 1 {
    return typeof value === 'number' && (value === 0 || value === 1);
}

/** Rising ranges that do not touch. */
function isPositionRanges(value: unknown): value is readonly PositionRange[] {
    return Array.isArray(value) && value.length <= AL_MESSAGE_RESOURCE_LIMITS.repairRanges &&
        value.every(isPositionRange) &&
        value.every(([from], index) => index === 0 || from > value[index - 1]![1] + 1);
}

function isPositionRange(value: unknown): value is PositionRange {
    return Array.isArray(value) && value.length === 2 && isPosition(value[0]) && isPosition(value[1]) &&
        value[0] <= value[1];
}

function isStreamId(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= MAX_STREAM_ID_LENGTH;
}

function isPosition(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}
