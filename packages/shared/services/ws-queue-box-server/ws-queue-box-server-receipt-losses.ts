import type { AdminOperationsAlmReceiptLosses } from '../../api/admin-operations-types.ts';

/**
 * The receipts this process's receipt aggregation lost, in its memory since it started, whether or not a receipt
 * observer is wired. Five are stated limits, not retried: a confirmation count that answered `conflict` (ruling
 * "Lost count"), a head that expired open, so no terminal receipt was sent (ruling R3's interim count), and the three
 * ways an ended head can yield no terminal `WS_OUTBOX` row (the ruling "Keep two steps" on the terminal receipt). The
 * sixth is an `end` that failed (D1147), which this process does not retry and a later `end` can still make good. It
 * writes nothing anywhere.
 */
export class WsQueueBoxServerReceiptLosses {
    #droppedCounts = 0;
    #expiredOpenReceipts = 0;
    #unstoredTerminalReceipts = 0;
    #absentEndedHeads = 0;
    #abandonedEndedReceipts = 0;
    #failedEnds = 0;

    /** A count the record dropped: its confirmation row was not written, and the receipt may end without it. */
    recordDroppedCount(): void {
        this.#droppedCounts += 1;
    }

    /** A deadline pass that found no head: the head expired open, so its receipt ends with no terminal receipt. */
    recordExpiredOpenReceipt(): void {
        this.#expiredOpenReceipts += 1;
    }

    /** A terminal receipt the outbox answered with a verdict that stores no row and that no later attempt can change. */
    recordUnstoredTerminalReceipt(): void {
        this.#unstoredTerminalReceipts += 1;
    }

    /** An ended work row whose claim read no ended head: the head expired before its terminal receipt was written. */
    recordAbsentEndedHead(): void {
        this.#absentEndedHeads += 1;
    }

    /** An ended work row the work queue gave up on: its last attempt failed, or its claim ended non-retryable. */
    recordAbandonedEndedReceipt(): void {
        this.#abandonedEndedReceipts += 1;
    }

    /** An `end` the aggregation asked for that rejected: the head stays as it stood, and the caller still fails. */
    recordFailedEnd(): void {
        this.#failedEnds += 1;
    }

    getCounts(): AdminOperationsAlmReceiptLosses {
        return {
            droppedCounts: this.#droppedCounts,
            expiredOpenReceipts: this.#expiredOpenReceipts,
            unstoredTerminalReceipts: this.#unstoredTerminalReceipts,
            absentEndedHeads: this.#absentEndedHeads,
            abandonedEndedReceipts: this.#abandonedEndedReceipts,
            failedEnds: this.#failedEnds
        };
    }
}
