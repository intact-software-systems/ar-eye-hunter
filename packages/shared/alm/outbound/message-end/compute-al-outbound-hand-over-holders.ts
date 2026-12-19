import { decodePersistedALMessageRow } from '../../../al-contracts/al-message-persistence-validation.ts';
import { NEW_AND_RETRY_STATUSES, type ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALStoredOutboundMessage } from '../admission/al-outbound-admission-validation.ts';
import type {
    ALOutboundStoredSend,
    ALOutboundStoredSends
} from '../admission/sequencing/read-al-outbound-stored-sends.ts';
import type { ALOutboundEndedSend } from '../admission/sequencing/to-al-outbound-priors-past-superseded.ts';

/** What a hand-over's end of one recorded row read: the row, its sends, and its open receipt. */
export interface ALOutboundHandOverHoldersInput {
    readonly stored: ALStoredOutboundMessage;
    readonly sends: ALOutboundStoredSends;
    /** The sends this page's claims completed unsent once the message was handed over (`ALOutboundSendControls`). */
    readonly unsentSendIds: ReadonlySet<string>;
    readonly receipt: ALOutboundPendingAckSnapshot | undefined;
}

/** The stamp a hand-over's end writes on its row, and the sends no carrier claimed, which the same commit ends. */
export interface ALOutboundHandOverHolders {
    readonly mayHoldPeerIds: readonly string[];
    readonly endedSends: readonly ALOutboundEndedSend[];
}

/**
 * The recorded recipients this pair may have put the handed-over message on the wire toward (ruled 2026-12-19): one
 * a send serving it may have handed to a carrier, and one that answered the receipt. Only a send whose row never left
 * the queue unclaimed, or was released only as not ready, provably was not, and one this page completed unsent once the
 * message was handed over, while its row still reads that first claim: it reads as a sent one's. Every other status
 * counts, and so does a send row gone, whose served recipients nobody can read; a claim another page holds may be
 * sending, even of a send this page recorded unsent. A relayed send counts for every recipient its hop serves. The
 * sends no carrier claimed are ended in the stamp's commit, which conflicts if one moved since this read, so none is
 * sent after the stamp names its recipients out. Undefined for a row that records no recipients, or whose canonical
 * row is gone: there is nothing to read the sends by, and any recipient may hold the message.
 */
export function computeALOutboundHandOverHolders(
    input: ALOutboundHandOverHoldersInput
): ALOutboundHandOverHolders | undefined {
    const { stored, sends: { canonical, sends }, unsentSendIds, receipt } = input;
    if (stored.sentPositions === null || canonical === undefined) {
        return undefined;
    }
    const answered = new Set([
        ...receipt?.ackedPeerIds ?? [],
        ...receipt?.outsideAudiencePeerIds ?? [],
        ...receipt?.refusedPeers.map((refusal) => refusal.peerId) ?? []
    ]);
    const mayHoldPeerIds = Object.keys(stored.sentPositions).filter((recipientPeerId) =>
        answered.has(recipientPeerId) ||
        sends.some((send) =>
            isServing(send, recipientPeerId) && !isUnclaimedSend(send) && !isRecordedUnsent(send, unsentSendIds)
        )
    );
    const { msgId, traceId } = decodePersistedALMessageRow(canonical).id;
    const endedSends = sends.flatMap((send) =>
        isUnclaimedSend(send) ? [{ effectId: send.effectId, observed: send.observed, msgId, traceId }] : []
    );
    return { mayHoldPeerIds, endedSends };
}

/** A send row gone serves everyone: nobody can read whom it served. */
function isServing(send: ALOutboundStoredSend, recipientPeerId: string): boolean {
    return send.observed === undefined || send.servedRecipientPeerIds === null ||
        send.servedRecipientPeerIds.includes(recipientPeerId);
}

/**
 * A send this page completed unsent on its first counted claim (`ALOutboundSendControls.recordEndedBeforeEffect`), whose
 * row still reads that claim. A later claim, another page's after this page's lease lapsed, may have sent it.
 */
function isRecordedUnsent(send: ALOutboundStoredSend, unsentSendIds: ReadonlySet<string>): boolean {
    return send.observed !== undefined && send.observed.dequeueAudit.attempts === 1 && unsentSendIds.has(send.effectId);
}

/**
 * A send no carrier was handed: still new, or released for a retry only as not ready, which refunds the attempt. A
 * failed attempt keeps its count, since its carrier may have submitted the copy.
 */
function isUnclaimedSend(
    send: ALOutboundStoredSend
): send is Extract<ALOutboundStoredSend, { observed: ResourceEntry; }> {
    return send.observed !== undefined && NEW_AND_RETRY_STATUSES.has(send.observed.status) &&
        send.observed.dequeueAudit.attempts === 0;
}
