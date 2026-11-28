import type { ALReceiptRecord } from '../../../alm/receipt-record/al-receipt-record.ts';
import { computeWsQueueBoxServerUnconfirmedRecipients } from '../receipt/compute-ws-queue-box-server-unconfirmed-recipients.ts';

import type { WsQueueBoxServerLiveResendEntry } from './compute-ws-queue-box-server-live-resend-entry.ts';

/** `next` is the entry to schedule again, absent when this was the last resend the attempts or the deadline allow. */
export type WsQueueBoxServerLiveResendTick =
    | { readonly kind: 'drop'; }
    | {
        readonly kind: 'resend';
        readonly recipientPeerIds: readonly string[];
        readonly next: WsQueueBoxServerLiveResendEntry | undefined;
    };

const DROP: WsQueueBoxServerLiveResendTick = { kind: 'drop' };

/**
 * What one due entry does at `nowMs`, from its receipt as read: a resend to the expected recipients the server sent
 * and the record has not answered, or a drop when the receipt is absent or over, the entry's own deadline has passed,
 * or nobody is owed. The tick never ends the receipt (D11): a head every recipient answered is dropped as it is.
 */
export function computeWsQueueBoxServerLiveResendTick(
    entry: WsQueueBoxServerLiveResendEntry,
    view: ALReceiptRecord.View | undefined,
    nowMs: number
): WsQueueBoxServerLiveResendTick {
    if (view === undefined || entry.deadlineAtMs <= nowMs) {
        return DROP;
    }
    const { expectedRecipientPeerIds, neverSentRecipientPeerIds, deadlineAtMs } = view.head.opening;
    const sentPeerIds = [...new Set(expectedRecipientPeerIds)].filter((peerId) =>
        !neverSentRecipientPeerIds.includes(peerId)
    );
    const owed = computeWsQueueBoxServerUnconfirmedRecipients(sentPeerIds, view, nowMs);
    if (owed === undefined || owed.length === 0) {
        return DROP;
    }
    const nextDueAtMs = nowMs + entry.intervalMs;
    const attemptsLeft = entry.attemptsLeft - 1;
    const isLast = attemptsLeft <= 0 || nextDueAtMs >= Math.min(entry.deadlineAtMs, deadlineAtMs);
    return {
        kind: 'resend',
        recipientPeerIds: owed,
        next: isLast ? undefined : { ...entry, dueAtMs: nextDueAtMs, attemptsLeft }
    };
}
