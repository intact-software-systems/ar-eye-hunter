import type { AdminOperationsAlmReceiptLosses } from '../../api/admin-operations-types.ts';

/**
 * The receipts this process's receipt aggregation lost, in its memory since it started, whether or not a receipt
 * observer is wired. Each is a stated limit, not retried: a confirmation count that answered `conflict` (ruling
 * "Lost count"), and a head that expired open, so no terminal receipt was sent (ruling R3's interim count). It writes
 * nothing anywhere.
 */
export class WsQueueBoxServerReceiptLosses {
    #droppedCounts = 0;
    #expiredOpenReceipts = 0;

    /** A count the record dropped: its confirmation row was not written, and the receipt may end without it. */
    recordDroppedCount(): void {
        this.#droppedCounts += 1;
    }

    /** A deadline pass that found no head: the head expired open, so its receipt ends with no terminal receipt. */
    recordExpiredOpenReceipt(): void {
        this.#expiredOpenReceipts += 1;
    }

    getCounts(): AdminOperationsAlmReceiptLosses {
        return { droppedCounts: this.#droppedCounts, expiredOpenReceipts: this.#expiredOpenReceipts };
    }
}
