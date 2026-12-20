import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { ALOutboundDurableEffect } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { captureALOutboundPolicy } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import { decodeALOutboundEffectPayload } from '@shared/alm/outbound/al-outbound-effect-validation.ts';
import { toALOutboundPendingAdmissionId } from '@shared/alm/outbound/al-outbound-pending-admission.ts';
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

describe('the past-end marker of a stored send row (D1126)', () => {
    it('decodes a relay\'s retried-forward copy past its message\'s end with its marker', () => {
        expect(decodeSendRow({ servedRecipientPeerIds: null, pastEnd: true })).toMatchObject({ pastEnd: true });
    });

    it.each([false, 'true', 1, null])('refuses a send row whose marker is %j', (pastEnd) => {
        expect(() => decodeSendRow({ servedRecipientPeerIds: null, pastEnd })).toThrow(
            new TypeError('Persisted AL past-end send marker must be true')
        );
    });

    it('decodes a send row written without the marker as a receipted send', () => {
        expect(decodeSendRow({ servedRecipientPeerIds: null })).not.toHaveProperty('pastEnd');
    });
});

describe('the recipients a pending admission row records for its copies', () => {
    it.each([
        { label: 'one set for each copy its plan prepared', served: [['b'], ['c', 'd']] },
        { label: 'none, as a plan that states none records', served: null }
    ])('decodes $label', ({ served }) => {
        expect(decodePendingRow({ servedRecipientPeerIds: served })).toMatchObject({ servedRecipientPeerIds: served });
    });

    it.each([
        {
            label: 'no served recipients, as a row written before they were stored',
            served: undefined,
            refusal: 'Persisted AL section is missing mandatory fields'
        },
        {
            label: 'a set for a copy it does not prepare',
            served: [['b'], ['c'], ['d']],
            refusal: 'Outbound plan states served recipients for a copy it does not prepare'
        },
        {
            label: 'fewer sets than the copies it prepares',
            served: [['b']],
            refusal: 'Outbound plan states served recipients for a copy it does not prepare'
        },
        {
            label: 'a repeated recipient',
            served: [['b', 'b'], ['c']],
            refusal: 'Stored served recipients contain duplicates'
        },
        {
            label: 'more recipients than a collection holds',
            served: [
                Array.from({ length: AL_MESSAGE_RESOURCE_LIMITS.collectionEntries + 1 }, (_, index) => `p${index}`),
                ['c']
            ],
            refusal: 'Stored admission array is invalid'
        }
    ])('refuses a pending row that keeps $label', ({ served, refusal }) => {
        expect(() => decodePendingRow(served === undefined ? {} : { servedRecipientPeerIds: served })).toThrow(
            new TypeError(refusal)
        );
    });
});

/** A stored pending admission of two copies keeping the given served recipients, or none when the field is left out. */
function decodePendingRow(
    served: { readonly servedRecipientPeerIds?: readonly (readonly string[])[] | null; }
): ALOutboundDurableEffect<typeof PREPARED> {
    return decodeALOutboundEffectPayload(
        {
            kind: 'admit-message',
            message: REFERENCE,
            policy: captureALOutboundPolicy({
                msg: MESSAGE,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [PREPARED, PREPARED]
            }),
            preparedMessages: [PREPARED, PREPARED],
            ...served
        },
        toALOutboundPendingAdmissionId(REFERENCE),
        { message: MESSAGE, decodePrepared: () => PREPARED }
    );
}

/** A stored send row keeping the given served recipients and past-end marker, or none when a field is left out. */
function decodeSendRow(
    served: { readonly servedRecipientPeerIds?: readonly string[] | null; readonly pastEnd?: boolean | string | number | null; }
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
