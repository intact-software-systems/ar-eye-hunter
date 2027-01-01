import { isApiJsonObject, type ApiJsonValue } from '../../api/api-json-value.ts';
import type { ALMessage } from '../al-contract.ts';
import { toALMessageId, toALMessageIdRandomPart } from '../message-id/al-message-id.ts';
import { SLIM_FORM_MARKER, toSlimFormDefaults, type FieldDefaults } from './parse-al-wire-text.ts';

/**
 * The text a carrier sends for a value: a message in the slim form, which `parseALWireText` restores to what the message's JSON
 * text parses to, and any other value as JSON.
 */
export function toALWireText(value: ApiJsonValue | object): string {
    if (!isSlimFormMessage(value)) {
        return JSON.stringify(value);
    }
    const { id, route, payload, qos } = value;
    const randomPart = toALMessageIdRandomPart(id.msgId);
    const isNamedByRandomPart = id.msgId === toALMessageId(randomPart, id.senderId);
    // A text frame cannot carry a lone surrogate, so a payload with one stays in the header, where JSON escapes it.
    const payloadText = payload.resource.isWellFormed() ? payload.resource : '';
    const defaults = toSlimFormDefaults(value, payloadText);
    const header = toSlimFields({
        ...value,
        id: toSlimFields(isNamedByRandomPart ? { random: randomPart, ...id, msgId: undefined } : id, defaults.id),
        route: toSlimFields(route, defaults.route),
        payload: toSlimFields(payload, defaults.payload),
        qos: qos && toSlimFields(qos, defaults.qos)
    }, { ...defaults.message, payload: {} });
    return `${SLIM_FORM_MARKER}${JSON.stringify(header)}\n${payloadText}`;
}

/** `null` in the header says that a field is absent, so a value with a null of its own, which no `ALMessage` has, goes as JSON. */
function isSlimFormMessage(value: ApiJsonValue | object): value is ALMessage {
    const { id, route, payload, qos = {} }: Partial<ALMessage> = Object(value);
    return [value, id, route, payload, qos].every((section) =>
        isApiJsonObject(section) && !Object.values(section).includes(null)
    ) && typeof id?.msgId === 'string' && typeof payload?.resource === 'string';
}

/** The fields without each one that has its default, and with `null` for each one that is absent although it has a default. */
function toSlimFields(fields: object, defaults: FieldDefaults): object {
    const slim: Record<string, ApiJsonValue | object | undefined> = { ...fields };
    for (const [field, usual] of Object.entries(defaults)) {
        const value = slim[field];
        if (usual !== undefined && value === undefined) {
            slim[field] = null;
        }
        else if (value === usual || JSON.stringify(value) === JSON.stringify(usual)) {
            slim[field] = undefined;
        }
    }
    return slim;
}
