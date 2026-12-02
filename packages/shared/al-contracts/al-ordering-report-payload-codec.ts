import {
    decodeControlIdentifier,
    decodeControlIdentifierArray,
    decodeControlNumber,
    decodeControlRecord
} from './al-control-field-decoders.ts';
import { decodeALReceiptIdentifier } from './al-control-value-codec.ts';
import type { ALOrderingReportPayload } from './al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from './al-message-resource-limits.ts';

/** A report whose dropped sessions lie outside its audience names sessions it never routed to: malformed. */
export function decodeALOrderingReportPayload(value: unknown): ALOrderingReportPayload {
    const record = decodeControlRecord(value, [
        'msgId',
        'originPeerId',
        'orderingKey',
        'seq',
        'audiencePeerIds',
        'droppedPeerIds',
        'observedAtEpochMs'
    ]);
    const audiencePeerIds = decodeControlIdentifierArray(record.audiencePeerIds, 'ordering report audience identity');
    const droppedPeerIds = decodeControlIdentifierArray(record.droppedPeerIds, 'ordering report dropped identity');
    if (droppedPeerIds.some((peerId) => !audiencePeerIds.includes(peerId))) {
        throw new TypeError('Ordering report names a dropped session outside its audience');
    }
    const seq = decodeControlNumber(record.seq, 'ordering report sequence');
    if (seq === 0) {
        throw new TypeError('Ordering report sequence is invalid');
    }
    return {
        msgId: decodeALReceiptIdentifier(record.msgId, 'ordering report message ID', 'message-id'),
        originPeerId: decodeALReceiptIdentifier(record.originPeerId, 'ordering report origin identity', 'peer-id'),
        orderingKey: decodeControlIdentifier(
            record.orderingKey,
            'ordering report ordering key',
            AL_MESSAGE_RESOURCE_LIMITS.payloadBytes
        ),
        seq,
        audiencePeerIds,
        droppedPeerIds,
        observedAtEpochMs: decodeControlNumber(record.observedAtEpochMs, 'ordering report observation time')
    };
}
