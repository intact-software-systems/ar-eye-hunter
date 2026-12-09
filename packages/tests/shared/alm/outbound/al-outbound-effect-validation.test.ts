import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { ALOutboundDurableEffect } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { decodeALOutboundEffectPayload } from '@shared/alm/outbound/al-outbound-effect-validation.ts';
import { toALOutboundPreparedFingerprint } from '@shared/alm/outbound/to-al-outbound-prepared-fingerprint.ts';

const MESSAGE: ALMessage = {
    id: { v: 4, msgId: 'message', senderId: 'sender', ts: 0, traceId: 'trace-al-outbound-effect-validation' },
    route: { topicId: 'chat', resourceId: 'resource', contextId: 'room' },
    payload: { typeId: 'chat.text.v1', resource: '"hello"' },
    constraints: { expiresAtMs: 60_000 }
};
const REFERENCE = {
    key: { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'canonical', contextId: 'server' },
    typeId: 'chat.text.v1',
    scope: 'outbound',
    msgId: 'message',
    senderId: 'sender',
    identity: '[3,"sender","message",0,null,null]',
    expiresAtMs: 60_000
};
const PREPARED = { payload: 'copy' };
const FINGERPRINT = toALOutboundPreparedFingerprint(PREPARED);
const EFFECT_ID = `send:message:immediate:initial:0:${FINGERPRINT}`;

describe('the recipients a stored send row serves', () => {
    it.each([
        { label: 'the recipients its plan stated', served: ['b', 'd'] },
        { label: 'none stated, so every recipient its message records', served: null }
    ])('decodes $label', ({ served }) => {
        expect(decodeSendRow({ servedRecipientPeerIds: served })).toMatchObject({ servedRecipientPeerIds: served });
    });

    it.each([
        { label: 'no served recipients, as a row written before they were stored', served: undefined },
        { label: 'an empty recipient', served: [''] },
        { label: 'a repeated recipient', served: ['b', 'b'] },
        {
            label: 'more recipients than a collection holds',
            served: Array.from({ length: AL_MESSAGE_RESOURCE_LIMITS.collectionEntries + 1 }, (_, index) => `p${index}`)
        }
    ])('refuses a send row that keeps $label', ({ served }) => {
        expect(() => decodeSendRow(served === undefined ? {} : { servedRecipientPeerIds: served })).toThrow(TypeError);
    });
});

/** A stored send row keeping the given served recipients, or none when the field is left out. */
function decodeSendRow(
    served: { readonly servedRecipientPeerIds?: readonly string[] | null; }
): ALOutboundDurableEffect<typeof PREPARED> {
    return decodeALOutboundEffectPayload(
        {
            kind: 'send-prepared',
            message: REFERENCE,
            prepared: PREPARED,
            preparedFingerprint: FINGERPRINT,
            attemptIdentity: 'initial',
            phase: 'immediate',
            ...served
        },
        EFFECT_ID,
        { message: MESSAGE, decodePrepared: () => PREPARED }
    );
}
