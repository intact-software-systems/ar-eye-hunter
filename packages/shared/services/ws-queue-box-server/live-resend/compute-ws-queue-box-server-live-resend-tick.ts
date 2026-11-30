import type { ALReceiptRecord } from '../../../alm/receipt-record/al-receipt-record.ts';
import { computeWsQueueBoxServerUnconfirmedRecipients } from '../receipt/compute-ws-queue-box-server-unconfirmed-recipients.ts';

import type { WsQueueBoxServerLiveResendEntry } from './compute-ws-queue-box-server-live-resend-entry.ts';

/**
 * `drop` names why the entry ends: its own `deadline` passed, its receipt is absent (`no-receipt`), or the receipt owes
 * nobody any more (`nobody-owed`). `resend` names the recipients an `unconfirmed` entry's receipt owes; `republish`
 * publishes an `unpublished` entry's send again to whom it was first published. `next` is the entry to schedule again,
 * absent when this was the last attempt the attempts or the deadline allow.
 */
export type WsQueueBoxServerLiveResendTick =
    | { readonly kind: 'drop'; readonly reason: 'deadline' | 'no-receipt' | 'nobody-owed'; }
    | {
        readonly kind: 'resend';
        readonly recipientPeerIds: readonly string[];
        readonly next: WsQueueBoxServerLiveResendEntry | undefined;
    }
    | { readonly kind: 'republish'; readonly next: WsQueueBoxServerLiveResendEntry | undefined; };

/**
 * What a republication did: `published` a copy, to `recipientCount` recipients, the owed ones still live in the room,
 * or 0 for a send that names no room; `refused` it at authorization; found it `owed-to-nobody` live; or met a notice
 * transport that threw again (`transport-failed`). Only `published` wrote anybody a copy.
 */
export type WsQueueBoxServerLiveResendRepublication =
    | { readonly outcome: 'published'; readonly recipientCount: number; }
    | { readonly outcome: 'refused' | 'owed-to-nobody' | 'transport-failed'; };

/**
 * What one due entry does at `nowMs`. An `unpublished` entry reads no receipt and is published again until its
 * deadline. An `unconfirmed` one is resent, from its receipt as read, to the expected recipients the server sent and
 * the record has not answered, or dropped when the receipt is absent or over, the entry's own deadline has passed, or
 * nobody is owed. The tick never ends the receipt (D11): a head every recipient answered is dropped as it is.
 */
export function computeWsQueueBoxServerLiveResendTick(
    entry: WsQueueBoxServerLiveResendEntry,
    view: ALReceiptRecord.View | undefined,
    nowMs: number
): WsQueueBoxServerLiveResendTick {
    if (entry.deadlineAtMs <= nowMs) {
        return { kind: 'drop', reason: 'deadline' };
    }
    if (entry.kind === 'unpublished') {
        return { kind: 'republish', next: computeWsQueueBoxServerLiveResendNextEntry(entry, nowMs) };
    }
    if (view === undefined) {
        return { kind: 'drop', reason: 'no-receipt' };
    }
    const { expectedRecipientPeerIds, neverSentRecipientPeerIds } = view.head.opening;
    const sentPeerIds = [...new Set(expectedRecipientPeerIds)].filter((peerId) =>
        !neverSentRecipientPeerIds.includes(peerId)
    );
    const owed = computeWsQueueBoxServerUnconfirmedRecipients(sentPeerIds, view, nowMs);
    if (owed === undefined || owed.length === 0) {
        return { kind: 'drop', reason: 'nobody-owed' };
    }
    return { kind: 'resend', recipientPeerIds: owed, next: computeWsQueueBoxServerLiveResendNextEntry(entry, nowMs) };
}

/**
 * The entry to schedule once a tick's republication answered `republication`: a resend's next entry whatever it
 * answered, since the next tick reads the receipt afresh; a republication's only when the transport threw again, so an
 * `unpublished` entry ends at its first notice the transport took (M7), or once it is refused or owed to nobody.
 */
export function resolveWsQueueBoxServerLiveResendNextEntry(
    tick: Exclude<WsQueueBoxServerLiveResendTick, { readonly kind: 'drop'; }>,
    republication: WsQueueBoxServerLiveResendRepublication
): WsQueueBoxServerLiveResendEntry | undefined {
    return tick.kind === 'resend' || republication.outcome === 'transport-failed' ? tick.next : undefined;
}

/**
 * The entry once a tick at `nowMs` has spent one attempt, whether its resend went out or failed: due one interval
 * after that tick, or nothing when no attempt is left or the next would reach the entry's deadline.
 */
export function computeWsQueueBoxServerLiveResendNextEntry(
    entry: WsQueueBoxServerLiveResendEntry,
    nowMs: number
): WsQueueBoxServerLiveResendEntry | undefined {
    const dueAtMs = nowMs + entry.intervalMs;
    const attemptsLeft = entry.attemptsLeft - 1;
    return attemptsLeft <= 0 || dueAtMs >= entry.deadlineAtMs ? undefined : { ...entry, dueAtMs, attemptsLeft };
}
