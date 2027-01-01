import type { ALMessage, ALTargets } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import type { EdgeSavedSend } from './edge-saved-sends.ts';
import type { EdgeSenderLedger } from './edge-sender-ledger.ts';
import type { EdgeOwnSend } from './to-edge-own-send.ts';

/** A send of this page as its ledger opens it. */
export function toEdgeLedgerSend(
    { message, receiptWaitMs, isSaved }: EdgeOwnSend,
    /** As the sender gave it, before its audience was frozen. */
    original: ALMessage,
    hasFallback: boolean
): EdgeSenderLedger.Send<ALMessage> {
    return {
        ...toMessageFacts(message),
        streamKey: toStreamKey(original.targets),
        endAfterMs: receiptWaitMs,
        hasFallback,
        isSaved
    };
}

/**
 * A saved send of the page before this one. While somebody is missing, a page saves the send each time it falls due for
 * them, in the room or not, at most `longestWaitMs` apart. So what passed beyond that since it was saved is time without a page, and does not count, as
 * it does not for today's receipts.
 */
export function toEdgeResumedLedgerSend(
    { message, hasFallback, endsAtMs, savedAtMs }: EdgeSavedSend,
    longestWaitMs: number,
    nowMs: number
): EdgeSenderLedger.Send<ALMessage> {
    return {
        ...toMessageFacts(message),
        streamKey: toStreamKey(message.targets),
        endAfterMs: endsAtMs - Math.min(nowMs, savedAtMs + longestWaitMs),
        hasFallback,
        isSaved: true
    };
}

function toMessageFacts(
    message: ALMessage
): Pick<EdgeSenderLedger.Send<ALMessage>, 'msgId' | 'message' | 'audience' | 'byteLength' | 'expiresAtMs'> {
    return {
        msgId: message.id.msgId,
        message,
        audience: resolveALFrozenMulticastAudience(message.targets)?.recipientPeerIds ?? [],
        byteLength: computeUtf8ByteLength(message.payload.resource),
        expiresAtMs: message.constraints?.expiresAtMs ?? Infinity
    };
}

/** Sends that name their audience in the same words share a stream; what the page knew of the room when it sent does not matter. */
function toStreamKey(targets: ALTargets | undefined): string {
    if (targets?.mode !== 'multicast' && targets?.mode !== 'broadcast') {
        return '';
    }
    const { minSnapshotVersion: _minimum, rosterVersion: _roster, ...audience } = targets;
    return JSON.stringify(audience);
}
