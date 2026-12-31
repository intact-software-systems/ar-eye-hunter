import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../api/api-json-value.ts';
import { AL_MESSAGE_ENVELOPE_VERSION, type ALDelivery } from '../al-contract.ts';
import { toALMessageId, toALMessageIdRandomPart } from '../message-id/al-message-id.ts';
import { toDefaultALMaxStalenessMs } from '../normalize-al-qos-policy.ts';

/**
 * No JSON text and no socket clock text starts with it. A reader restores what the text leaves out from the values in this
 * file, so a change to one of them, or to the envelope version, needs another marker.
 */
const SLIM_FORM_MARKER = 'al5';

/** The delivery the message builders give a targeted message whose sender asks for nothing else. */
const USUAL_DELIVERY = { ownership: 'shared', reliability: 'best-effort', ack: 'none' } as const satisfies ALDelivery;

/** What a field stands for when the header leaves it out; `undefined` where this message has no such value. */
type FieldDefaults = Readonly<Record<string, ApiJsonValue | undefined>>;

/**
 * The value a carrier's text frame holds: `JSON.parse` of the frame, or the same value out of the slim form of a message
 * (RW30). It throws what `JSON.parse` throws and trusts nothing it restores; the receiver decodes the value as before.
 *
 * The slim form is the marker, one line of JSON and then the text of `payload.resource`, unchanged. The line is the message
 * without what it repeats or what almost every message has. `null` there says that the message has no such field.
 */
export function parseALWireText(text: string): ApiJsonValue {
    if (!text.startsWith(SLIM_FORM_MARKER)) {
        // Without a reviver JSON.parse produces only JSON values.
        return JSON.parse(text) as ApiJsonValue;
    }
    const headerEnd = text.indexOf('\n');
    if (headerEnd === -1) {
        throw new SyntaxError('A slim AL message has a line break after its header');
    }
    const header = JSON.parse(text.slice(SLIM_FORM_MARKER.length, headerEnd)) as ApiJsonValue;
    return isApiJsonObject(header) ? toMessageValue(header, text.slice(headerEnd + 1)) : header;
}

function toMessageValue(header: ApiJsonObject, payloadText: string): ApiJsonObject {
    const id = toMessageIdValue(header.id);
    const { msgId, ts, senderId } = toFields(id);
    const randomPart = typeof msgId === 'string' ? toALMessageIdRandomPart(msgId) : undefined;
    const route = toRestoredValue(header.route, {
        resourceId: randomPart,
        contextId: toFields(toFields(header.targets).groupRef).groupId
    });
    const payload = toRestoredValue(header.payload, {
        typeId: toFields(route).topicId,
        contentType: 'application/json',
        resource: payloadText
    });
    return {
        ...toRestoredFields(header, {
            audit: { createdBy: senderId, createdTs: ts },
            delivery: USUAL_DELIVERY
        }),
        id: toRestoredValue(id, { v: AL_MESSAGE_ENVELOPE_VERSION, traceId: randomPart }),
        route,
        payload,
        ...(header.qos === undefined ? {} : { qos: toQosValue(header, toFields(payload).typeId) })
    };
}

/** An id that ends with its sender is written as its random part, under a name of its own. */
function toMessageIdValue(written: ApiJsonValue | undefined): ApiJsonValue | undefined {
    const { random, ...id } = toFields(written);
    return typeof random === 'string' && typeof id.senderId === 'string'
        ? { ...id, msgId: toALMessageId(random, id.senderId) }
        : written;
}

function toQosValue({ qos, constraints }: ApiJsonObject, typeId: ApiJsonValue): ApiJsonValue {
    const { expiresAtMs } = toFields(constraints);
    return toRestoredValue(qos, {
        durability: { algo: 'volatile' },
        expiry: expiresAtMs === undefined || typeof typeId !== 'string'
            ? undefined
            : { algo: 'expires-at', opts: { expiresAtMs, maxStalenessMs: toDefaultALMaxStalenessMs(typeId) } }
    });
}

/** A value that is no object stays as it is, for the receiver to refuse. */
function toRestoredValue(written: ApiJsonValue | undefined, defaults: FieldDefaults): ApiJsonValue {
    return written === undefined || isApiJsonObject(written) ? toRestoredFields(written ?? {}, defaults) : written;
}

function toRestoredFields(written: ApiJsonObject, defaults: FieldDefaults): ApiJsonObject {
    const fields: Record<string, ApiJsonValue> = { ...written };
    for (const [field, value] of Object.entries(defaults)) {
        if (value === undefined) {
            continue;
        }
        if (fields[field] === undefined) {
            fields[field] = value;
        }
        else if (fields[field] === null) {
            delete fields[field];
        }
    }
    return fields;
}

function toFields(value: ApiJsonValue | undefined): ApiJsonObject {
    return isApiJsonObject(value) ? value : {};
}
