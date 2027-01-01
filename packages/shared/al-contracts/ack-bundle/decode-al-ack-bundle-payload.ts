import { requireExactKeys, requireRecord } from '../../api/exact-object-decoding.ts';
import { decodeALAckPayload } from '../al-control-value-codec.ts';
import type { ALAckPayload } from '../al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../al-message-resource-limits.ts';

/**
 * The ACKs a bundle's payload states between the peers its envelope names, each decoded as a lone ACK's payload is.
 * Throws a `TypeError` for a payload that says more or less than a bundle does.
 */
export function decodeALAckBundlePayload(
    value: unknown,
    peers: Pick<ALAckPayload, 'fromPeerId' | 'toPeerId'>
): readonly ALAckPayload[] {
    const bundle = requireRecord(value, 'ACK bundle');
    requireExactKeys(bundle, ['ackedMsgId', 'originPeerId', 'confirmations'], 'ACK bundle');
    const { ackedMsgId, originPeerId, confirmations } = bundle;
    if (
        !Array.isArray(confirmations) || confirmations.length === 0 ||
        confirmations.length > AL_MESSAGE_RESOURCE_LIMITS.collectionEntries
    ) {
        throw new TypeError('ACK bundle confirmations are invalid');
    }
    return confirmations.map((entry) => {
        const confirmation = requireRecord(entry, 'ACK bundle confirmation');
        requireExactKeys(
            confirmation,
            ['logicalRecipientPeerId', 'status', 'observedAtEpochMs', 'proof'],
            'ACK bundle confirmation'
        );
        return decodeALAckPayload({ ...confirmation, ...peers, ackedMsgId, originPeerId, carrier: 'rtc' });
    });
}
