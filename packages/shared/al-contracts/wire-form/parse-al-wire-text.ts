import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../api/api-json-value.ts';
import { AL_MESSAGE_ENVELOPE_VERSION, type ALDelivery } from '../al-contract.ts';
import { toALMessageId, toALMessageIdRandomPart } from '../message-id/al-message-id.ts';
import { toDefaultALMaxStalenessMs } from '../normalize-al-qos-policy.ts';

/**
 * No JSON text and no socket clock text starts with it. A writer leaves out, and a reader restores, the values in this file,
 * so a change to one of them, or to the envelope version, needs another marker.
 */
export const SLIM_FORM_MARKER = 'al5';

/**
 * The delivery the browser's message sender gives a best-effort message that asks for no acknowledgement. The plain message
 * builders leave the ownership out, so a header says their delivery in full.
 */
const USUAL_DELIVERY = { ownership: 'shared', reliability: 'best-effort', ack: 'none' } as const satisfies ALDelivery;

/** What each of these fields stands for when the header leaves it out; `undefined` where this message has no such value. */
export type FieldDefaults = Record<string, ApiJsonValue | undefined>;

/** The sections the defaults are made of, as a message or a header that nothing has checked yet holds them. */
type SlimFormFacts = Partial<
    Readonly<Record<'id' | 'route' | 'targets' | 'constraints' | 'payload', ApiJsonValue | object>>
>;

/** The defaults of each section, and under `message` those of the envelope itself. */
type SlimFormDefaults = Readonly<Record<'id' | 'route' | 'payload' | 'qos' | 'message', FieldDefaults>>;

/**
 * The value a carrier's text frame holds: `JSON.parse` of the frame, or the same value out of the slim form of a message
 * (RW30). It throws what `JSON.parse` throws and trusts nothing it restores; the receiver decodes the value as before.
 *
 * The slim form is the marker, one line of JSON and then the text of `payload.resource`, unchanged. The line is the message
 * without what it repeats or what almost every message has. `null` for a field that has such a default says that the message
 * has no such field; any other `null` stays, for the receiver to refuse.
 */
export function parseALWireText(text: string): ApiJsonValue {
    if (!text.startsWith(SLIM_FORM_MARKER)) {
        // Without a reviver JSON.parse produces only JSON values.
        return JSON.parse(text) as ApiJsonValue;
    }
    const headerEnd = text.indexOf('\n');
    const header = JSON.parse(text.slice(SLIM_FORM_MARKER.length, headerEnd)) as ApiJsonValue;
    const payloadText = text.slice(headerEnd + 1);
    const isPayloadNamedTwice = payloadText !== '' && toFields(toFields(header).payload).resource !== undefined;
    // The payload text is a slice that keeps the whole frame in memory, so a frame is no larger than what it says.
    if (headerEnd !== SLIM_FORM_MARKER.length + JSON.stringify(header).length || isPayloadNamedTwice) {
        throw new SyntaxError('Not a slim AL message');
    }
    return toMessageValue(toFields(header), payloadText);
}

function toMessageValue(header: ApiJsonObject, payloadText: string): ApiJsonValue {
    const id = toMessageIdValue(header.id);
    const defaults = toSlimFormDefaults({ ...header, id }, payloadText);
    return toRestoredValue({
        ...header,
        id: toRestoredValue(id, defaults.id),
        route: toRestoredValue(header.route, defaults.route),
        payload: toRestoredValue(header.payload, defaults.payload),
        ...(header.qos === undefined ? {} : { qos: toRestoredValue(header.qos, defaults.qos) })
    }, defaults.message);
}

/** The defaults of a message, and of a header whose id names its message id. */
export function toSlimFormDefaults(
    { id, route, targets, constraints, payload }: SlimFormFacts,
    payloadText: string
): SlimFormDefaults {
    const { msgId, ts, senderId } = toFields(id);
    const randomPart = typeof msgId === 'string' ? toALMessageIdRandomPart(msgId) : undefined;
    const { topicId } = toFields(route);
    const { typeId = topicId } = toFields(payload);
    const { expiresAtMs } = toFields(constraints);
    const expiry = expiresAtMs === undefined || typeof typeId !== 'string'
        ? undefined
        : { algo: 'expires-at', opts: { expiresAtMs, maxStalenessMs: toDefaultALMaxStalenessMs(typeId) } };
    return {
        id: { v: AL_MESSAGE_ENVELOPE_VERSION, traceId: randomPart },
        route: { resourceId: randomPart, contextId: toFields(toFields(targets).groupRef).groupId },
        payload: { typeId: topicId, contentType: 'application/json', resource: payloadText },
        qos: { durability: { algo: 'volatile' }, expiry },
        message: { audit: { createdBy: senderId, createdTs: ts }, delivery: USUAL_DELIVERY }
    };
}

/** An id that ends with its sender is written as its random part, under a name that no message has. */
function toMessageIdValue(written: ApiJsonValue | undefined): ApiJsonValue | undefined {
    const { random, ...id } = toFields(written);
    return typeof random === 'string' && typeof id.senderId === 'string' && id.msgId === undefined
        ? { ...id, msgId: toALMessageId(random, id.senderId) }
        : written;
}

/**
 * The object with its defaults, without each of those fields that is `null` or has no default here. A value that is no object
 * stays as it is, for the receiver to refuse.
 */
function toRestoredValue(written: ApiJsonValue = {}, defaults: FieldDefaults): ApiJsonValue {
    if (!isApiJsonObject(written)) {
        return written;
    }
    const fields = { ...defaults, ...written };
    for (const field of Object.keys(defaults)) {
        if (fields[field] === undefined || fields[field] === null) {
            delete fields[field];
        }
    }
    return fields as ApiJsonObject;
}

function toFields(value: ApiJsonValue | object | undefined): ApiJsonObject {
    return isApiJsonObject(value) ? value : {};
}
