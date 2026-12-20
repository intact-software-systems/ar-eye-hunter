/**
 * The outbound admission state keys of one ordering track: its head, its messages by sequence, its recipients, and the
 * room-wide position its session's carriers share.
 */

/** The last sequence the outbound minted on one track; written beside the sender version that fences it. */
export function toALOutboundOrderingHeadKey(namespace: string, trackKey: string): string {
    return `${namespace}:ordering-head:${trackKey}`;
}

/** The last sequence the outbound sent one recipient on one track; written beside the head under the same fence. */
export function toALOutboundSentPositionKey(namespace: string, trackKey: string, recipientPeerId: string): string {
    return `${namespace}:sent-position:${JSON.stringify([trackKey, recipientPeerId])}`;
}

/** The start every `sent-position` key of one track shares and no key of another track does. */
export function toALOutboundSentPositionTrackPrefix(namespace: string, trackKey: string): string {
    return `${namespace}:sent-position:${JSON.stringify([trackKey]).slice(0, -1)},`;
}

/** The recipient a `sent-position` key of one track names; undefined for a key of another track or family. */
export function decodeALOutboundSentPositionRecipient(
    namespace: string,
    trackKey: string,
    key: string
): string | undefined {
    const prefix = toALOutboundSentPositionTrackPrefix(namespace, trackKey);
    const recipientPeerId = key.startsWith(prefix) ? decodeJsonString(key.slice(prefix.length, -1)) : undefined;
    return recipientPeerId !== undefined && toALOutboundSentPositionKey(namespace, trackKey, recipientPeerId) === key
        ? recipientPeerId
        : undefined;
}

/** A recipient of one track and a sequence of it. */
export interface ALOutboundDroppedPosition {
    readonly trackKey: string;
    readonly recipientPeerId: string;
    readonly seq: number;
}

/**
 * A recipient the WS dequeue did not send a handed-over sequence of one track, which the recording carrier already
 * recorded it at; the row holds the prior that sequence stated for it. Written beside the shared head by the ordering
 * report.
 */
export function toALOutboundDroppedPositionKey(namespace: string, position: ALOutboundDroppedPosition): string {
    return `${namespace}:dropped-position:${
        JSON.stringify([position.trackKey, position.recipientPeerId, position.seq])
    }`;
}

/** The start every `dropped-position` key of one track shares and no key of another track does. */
export function toALOutboundDroppedPositionTrackPrefix(namespace: string, trackKey: string): string {
    return `${namespace}:dropped-position:${JSON.stringify([trackKey]).slice(0, -1)},`;
}

/** The track, recipient and sequence a `dropped-position` key names; undefined for a key of another family or track. */
export function decodeALOutboundDroppedPositionKey(
    namespace: string,
    trackKey: string,
    key: string
): ALOutboundDroppedPosition | undefined {
    const family = `${namespace}:dropped-position:`;
    const position = key.startsWith(family) ? toDroppedPosition(key.slice(family.length)) : undefined;
    return position?.trackKey === trackKey && toALOutboundDroppedPositionKey(namespace, position) === key
        ? position
        : undefined;
}

/**
 * The sequences carriers of the session sent one track to an audience they did not record (a WS leg hands its
 * audience to the server) whose ordering report has not landed; written beside the shared head under its own guard.
 */
export function toALOutboundRoomSentFloorKey(namespace: string, trackKey: string): string {
    return `${namespace}:pending-report-floor:${trackKey}`;
}

/** The message the outbound admitted at one sequence of one track. */
export function toALOutboundOrderingMessageKey(namespace: string, trackKey: string, seq: number): string {
    return `${namespace}:ordering-message:${JSON.stringify([trackKey, seq])}`;
}

/** The start every `ordering-message` key of one track shares and no key of another track does. */
export function toALOutboundOrderingTrackPrefix(namespace: string, trackKey: string): string {
    return `${namespace}:ordering-message:${JSON.stringify([trackKey]).slice(0, -1)},`;
}

export interface ALOutboundOrderingPosition {
    readonly trackKey: string;
    readonly seq: number;
}

/** The track and sequence an `ordering-message` key names; undefined for a key of another family or namespace. */
export function decodeALOutboundOrderingMessageKey(
    namespace: string,
    key: string
): ALOutboundOrderingPosition | undefined {
    const family = `${namespace}:ordering-message:`;
    if (!key.startsWith(family)) {
        return undefined;
    }
    const position = toOrderingMessagePosition(key.slice(family.length));
    return position !== undefined && toALOutboundOrderingMessageKey(namespace, position.trackKey, position.seq) === key
        ? position
        : undefined;
}

function decodeJsonString(text: string): string | undefined {
    try {
        return decodeString(JSON.parse(text));
    }
    catch {
        return undefined;
    }
}

function decodeString(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
}

function toOrderingMessagePosition(tupleText: string): ALOutboundOrderingPosition | undefined {
    try {
        return decodeOrderingMessageTuple(JSON.parse(tupleText));
    }
    catch {
        return undefined;
    }
}

function toDroppedPosition(tupleText: string): ALOutboundDroppedPosition | undefined {
    try {
        return decodeDroppedPositionTuple(JSON.parse(tupleText));
    }
    catch {
        return undefined;
    }
}

function decodeDroppedPositionTuple(value: unknown): ALOutboundDroppedPosition | undefined {
    return Array.isArray(value) && value.length === 3 && typeof value[0] === 'string' &&
            typeof value[1] === 'string' && typeof value[2] === 'number'
        ? { trackKey: value[0], recipientPeerId: value[1], seq: value[2] }
        : undefined;
}

function decodeOrderingMessageTuple(value: unknown): ALOutboundOrderingPosition | undefined {
    return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number'
        ? { trackKey: value[0], seq: value[1] }
        : undefined;
}
