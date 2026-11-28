import type { ALReceiptRecord } from '../../../alm/receipt-record/al-receipt-record.ts';

/**
 * The candidates an open receipt has neither confirmed nor placed outside, in their own order; nothing once the
 * receipt has ended or its deadline has passed, when no confirmation can count any more.
 */
export function computeWsQueueBoxServerUnconfirmedRecipients(
    candidatePeerIds: readonly string[],
    view: ALReceiptRecord.View,
    nowMs: number
): readonly string[] | undefined {
    const { head, tally } = view;
    if (head.phase !== 'open' || head.opening.deadlineAtMs <= nowMs) {
        return undefined;
    }
    const answered = new Set([...tally.confirmedRecipientPeerIds, ...tally.outsideAudienceRecipientPeerIds]);
    return candidatePeerIds.filter((peerId) => !answered.has(peerId));
}
