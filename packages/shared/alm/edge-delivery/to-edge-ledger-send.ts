import type { ALMessage, ALTargets } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import { resolveALMessageEffectiveExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { resolveALRequestedAckAlgo } from '../../al-contracts/normalize-al-qos-policy.ts';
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
        streamKey: toStreamKey(message, original.targets),
        endAfterMs: receiptWaitMs,
        hasFallback,
        isSaved
    };
}

/**
 * A saved send of the page before this one. While somebody is missing, a page saves the send each time it falls due for
 * them, in the room or not, and each time a copy leaves. What passed beyond `standstillMs` since it was saved counts as time
 * without a page, which does not count for today's receipts either. A page whose wait was longer gives the send that much more.
 */
export function toEdgeResumedLedgerSend(
    { message, confirmed, hasFallback, hasLeft, endsAtMs, savedAtMs }: EdgeSavedSend,
    standstillMs: number,
    nowMs: number
): EdgeSenderLedger.ResumedSend<ALMessage> {
    // A fallback carrier does not wait for a link that may never come back.
    const isTimeRunning = hasLeft || hasFallback;
    return {
        ...toMessageFacts(message),
        confirmed,
        isTimeRunning,
        streamKey: toStreamKey(message, message.targets),
        endAfterMs: endsAtMs - (isTimeRunning ? Math.min(nowMs, savedAtMs + standstillMs) : savedAtMs),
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
        audience: readFrozenAudience(message),
        byteLength: computeUtf8ByteLength(message.payload.resource),
        expiresAtMs: resolveALMessageEffectiveExpireAtMs(message) ?? Infinity
    };
}

function readFrozenAudience({ targets }: ALMessage): readonly string[] {
    return resolveALFrozenMulticastAudience(targets)?.recipientPeerIds ?? [];
}

/**
 * Sends that name their audience in the same words share a stream; what the page knew of the room when it sent does not
 * matter. One to the leader names the room and goes to one player, so each leader has a stream of their own.
 */
function toStreamKey(message: ALMessage, targets: ALTargets | undefined): string {
    if (resolveALRequestedAckAlgo(message) === 'leader') {
        return JSON.stringify([readFrozenAudience(message), targets?.groupRef]);
    }
    if (targets?.mode !== 'multicast' && targets?.mode !== 'broadcast') {
        return '';
    }
    const { minSnapshotVersion: _minimum, rosterVersion: _roster, ...audience } = targets;
    return JSON.stringify(audience);
}
