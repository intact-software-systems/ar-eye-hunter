import type { ALDeliveryAdmissionVerdict } from '../../../alm/delivery/al-delivery-lifecycle.ts';

/**
 * What the ended work does with the outbox's verdict on a client send's terminal receipt: `stored` when the outbox
 * holds the row under the receipt's one control id, `retry` when a later attempt of the ended row can still store it,
 * and `lost` when none can, which the WS server counts.
 */
export type WsQueueBoxServerTerminalReceiptStorage = 'stored' | 'retry' | 'lost';

/**
 * A verdict that stores no row is a loss unless a later attempt can change it: the store or the commit failed, a
 * retained admission's replay is still to store the row (the next attempt reads `duplicate` once it has, and
 * `pending-terminated` if it never will), this process is stopping, or a refusal or a missing route names a passing
 * cause. The receipt's dispatch plan is fixed, so every other verdict repeats on every attempt; the receipt control's
 * expiry is fixed too, so `expired` never turns.
 */
export function resolveWsQueueBoxServerTerminalReceiptStorage(
    verdict: ALDeliveryAdmissionVerdict
): WsQueueBoxServerTerminalReceiptStorage {
    switch (verdict.kind) {
        case 'admitted':
        case 'duplicate':
            return 'stored';
        case 'storage-unavailable':
        case 'failed':
        case 'pending':
            return 'retry';
        case 'skipped':
            return verdict.reason === 'disposed' ? 'retry' : 'lost';
        case 'refused':
            return verdict.reason === 'capacity' || verdict.reason === 'congested' ? 'retry' : 'lost';
        case 'unroutable':
            return verdict.reason === 'no-route' ? 'lost' : 'retry';
        case 'deferred':
        case 'superseded':
        case 'expired':
            return 'lost';
    }
}
