export type WireValue = string | number | boolean | null | undefined | readonly WireValue[] | WireMessage;

/** One JSON message as the wire carries it; the replay rewrites messages without knowing each product's contract. */
export interface WireMessage {
    readonly [field: string]: WireValue;
}

export interface WireFix {
    readonly name: string;
    /** The messages the fix leaves of one member's traffic in one direction, in order. */
    readonly rewrite: (messages: readonly WireMessage[]) => readonly WireMessage[];
}

/** Ordered as the replay stacks them: messages that need not be sent go first, then what the rest carry. */
export const WIRE_FIXES: readonly WireFix[] = [
    { name: 'one copy of a snapshot page', rewrite: toSingleSnapshotPages },
    { name: 'silent liveness', rewrite: toMessagesWithoutHeartbeats },
    { name: 'one receipt per message', rewrite: toLastReceipts },
    { name: 'room event without unchanged room facts', rewrite: (messages) => messages.map(toLeanRoomEvent) },
    { name: 'platform payload as a value', rewrite: (messages) => messages.map(toValuePayload) },
    { name: 'lean envelope', rewrite: (messages) => messages.map(toLeanEnvelope) }
];

/** The app's own nesting, outside the platform's reach (RW5); replayed to show what the app could add. */
export const APP_VALUE_FIX: WireFix = {
    name: 'app payload as a value',
    rewrite: (messages) => messages.map((message) => toRecord(toUnnested(message)))
};

function toSingleSnapshotPages(messages: readonly WireMessage[]): readonly WireMessage[] {
    const seen = new Set<string>();
    return messages.filter((message) => {
        const page = readResource(message);
        if (page.kind !== 'state-snapshot-page') {
            return true;
        }
        const key = `${page.transferId}/${page.index}`;
        const isFirst = !seen.has(key);
        seen.add(key);
        return isFirst;
    });
}

/** Drops each heartbeat's event, the snapshot the same command published, and the acknowledgement either asked for. */
function toMessagesWithoutHeartbeats(messages: readonly WireMessage[]): readonly WireMessage[] {
    const heartbeats = new Set(messages.filter(isHeartbeatEvent).map((message) => toCommandId(readMessageId(message))));
    return messages.filter((message) => {
        const resource = readResource(message);
        const causes = [readMessageId(message), resource.originalMessageId, resource.ackedMsgId];
        // A sender's acknowledgements arrive without the events they answer, so a room delta's is dropped by its id.
        const isRoomDeltaAck = String(resource.ackedMsgId).includes(':member-state:delta-envelope:');
        return !isRoomDeltaAck && !causes.some((cause) => heartbeats.has(toCommandId(String(cause))));
    });
}

/** A send is receipted when the server admits it and again when its recipients confirm; only the last one stays. */
function toLastReceipts(messages: readonly WireMessage[]): readonly WireMessage[] {
    const lastByMessage = new Map(
        messages.filter(isReceipt).map((receipt) => [readResource(receipt).msgId, receipt] as const)
    );
    return messages.filter((message) =>
        !isReceipt(message) || lastByMessage.get(readResource(message).msgId) === message
    );
}

function isReceipt(message: WireMessage): boolean {
    return toTypeId(message) === 'al.control.receipt.v1';
}

function isHeartbeatEvent(message: WireMessage): boolean {
    const resource = readResource(message);
    return resource.eventType === 'session-heartbeat' || toRecord(resource.event).eventType === 'session-heartbeat';
}

function toCommandId(messageId: string): string {
    return messageId.split(/:(?:principal|member)-state:/)[0];
}

function toLeanRoomEvent(message: WireMessage): WireMessage {
    if (toRecord(message.payload).typeId !== 'group-state.event') {
        return message;
    }
    const { group: _group, ...delta } = readResource(message);
    const sessions = Array.isArray(delta.sessions)
        ? delta.sessions.map((session) => {
            const { publicationKey: _publicationKey, ...rest } = toRecord(session);
            return rest;
        })
        : delta.sessions;
    return withResource(message, JSON.stringify({ ...delta, sessions }));
}

function toValuePayload(message: WireMessage): WireMessage {
    const { resource } = toRecord(message.payload);
    if (typeof resource !== 'string') {
        return message;
    }
    const value = JSON.parse(resource);
    const page = toRecord(value);
    return withResource(
        message,
        page.kind === 'state-snapshot-page' && page.count === 1
            ? { ...page, chunk: JSON.parse(String(page.chunk)) }
            : value
    );
}

function toLeanEnvelope(message: WireMessage): WireMessage {
    const { audit: _audit, ...lean } = message;
    const { contentType: _contentType, ...payload } = toRecord(message.payload);
    const { recipientPeerIds: _recipientPeerIds, ...targets } = toRecord(message.targets);
    const { expiry, ...qos } = toRecord(message.qos);
    const isExpiryRepeated = toRecord(message.constraints).expiresAtMs !== undefined;
    return {
        ...lean,
        payload,
        ...(message.targets === undefined ? {} : { targets }),
        ...(message.qos === undefined ? {} : { qos: isExpiryRepeated ? qos : { ...qos, expiry } })
    };
}

export function toUnnested(value: WireValue): WireValue {
    if (typeof value === 'string' && /^["{[]/.test(value)) {
        try {
            return toUnnested(JSON.parse(value));
        }
        catch {
            return value;
        }
    }
    if (Array.isArray(value)) {
        return value.map(toUnnested);
    }
    return value !== null && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toUnnested(item)]))
        : value;
}

export function toTypeId(message: WireMessage): string {
    return String(toRecord(message.payload).typeId);
}

function readMessageId(message: WireMessage): string {
    return String(toRecord(message.id).msgId);
}

function readResource(message: WireMessage): WireMessage {
    const { resource } = toRecord(message.payload);
    return toRecord(typeof resource === 'string' ? JSON.parse(resource) : resource);
}

function withResource(message: WireMessage, resource: WireValue): WireMessage {
    return { ...message, payload: { ...toRecord(message.payload), resource } };
}

export function toRecord(value: WireValue): WireMessage {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as WireMessage : {};
}
