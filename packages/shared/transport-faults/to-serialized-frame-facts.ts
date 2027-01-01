import type { ALMessage } from '../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../al-contracts/al-control-type-ids.ts';
import { decodeALMessageValue } from '../al-contracts/al-message-persistence-validation.ts';
import {
    AL_EDGE_COPY_TYPE_ID,
    AL_EDGE_EVERY_WAY_COPY_TYPE_ID
} from '../al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { isEdgeConfirmationBundle } from '../alm/edge-delivery/edge-confirmation-bundle.ts';
import { decodeEdgeCopiedMessage } from '../alm/edge-delivery/edge-delivery-frames.ts';
import { isApiJsonObject, type ApiJsonObject } from '../api/api-json-value.ts';

/**
 * Both carriers write `JSON.stringify(ALMessage)`, so these facts are read out of the AL envelope:
 * the typeId sits under `payload`, and a control payload's own identities are a JSON string in
 * `payload.resource`. A copy of edge delivery reads as the message it carries.
 */
export interface SerializedFrameFacts {
    readonly typeId: string | undefined;
    readonly msgId: string | undefined;
    readonly referencedMsgId: string | undefined;
}

export function toSerializedFrameFacts(serialized: string): SerializedFrameFacts | undefined {
    try {
        return decodeSerializedFrameFacts(JSON.parse(serialized));
    }
    catch {
        return undefined;
    }
}

export function decodeSerializedFrameFacts(value: unknown): SerializedFrameFacts | undefined {
    const frame = isEdgeConfirmationBundle(value) ? value.first : value;
    if (!isApiJsonObject(frame)) {
        return undefined;
    }
    const id: ApiJsonObject = isApiJsonObject(frame.id) ? frame.id : {};
    const payload: ApiJsonObject = isApiJsonObject(frame.payload) ? frame.payload : {};
    const typeId = typeof payload.typeId === 'string' ? payload.typeId : undefined;
    if (typeId === AL_EDGE_COPY_TYPE_ID || typeId === AL_EDGE_EVERY_WAY_COPY_TYPE_ID) {
        const copied = decodeALMessageValue(frame).fold<ALMessage | undefined>(
            () => undefined,
            decodeEdgeCopiedMessage
        );
        return copied && { typeId: copied.payload.typeId, msgId: copied.id.msgId, referencedMsgId: undefined };
    }
    return {
        typeId,
        msgId: typeof id.msgId === 'string' ? id.msgId : undefined,
        referencedMsgId: typeId !== undefined && isALControlTypeId(typeId)
            ? decodeReferencedMsgId(payload.resource)
            : undefined
    };
}

/** An ack references the original message as `ackedMsgId`; a nack or repair references it as `msgId`. */
function decodeReferencedMsgId(resource: unknown): string | undefined {
    if (typeof resource !== 'string') {
        return undefined;
    }
    try {
        const control = JSON.parse(resource);
        if (!isApiJsonObject(control)) {
            return undefined;
        }
        if (typeof control.ackedMsgId === 'string') {
            return control.ackedMsgId;
        }
        return typeof control.msgId === 'string' ? control.msgId : undefined;
    }
    catch {
        return undefined;
    }
}
