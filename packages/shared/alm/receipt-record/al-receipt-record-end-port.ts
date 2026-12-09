import type { Either } from '../../resilience/Either.ts';

import type { ALReceiptRecordRef } from './al-receipt-record-keys.ts';
import type { ALReceiptRecordEndedHead } from './al-receipt-record-rows.ts';
import type { ALReceiptRecord } from './al-receipt-record.ts';

/**
 * VARIANT ONLY: branch `claude/alm-receipt-end-variant`, which never merges. It exists to measure a receipt's end
 * through AppInbox against today's direct write, and is deleted after the ruling.
 *
 * Ends an open head whose ending its caller read as due, in place of the record's own direct write: the port's
 * command reads the head and its confirmations again, and writes the ended head and its `AL_RECEIPT_ENDED` work row
 * in one AppInbox transaction. Of several callers ending one head, one gets the ended head and the rest `conflict`.
 */
export interface ALReceiptRecordEndPort {
    end(
        input: ALReceiptRecordEndPort.Input
    ): Promise<Either<ALReceiptRecord.HeadAbsent | ALReceiptRecord.Conflict, ALReceiptRecordEndedHead>>;
}

export namespace ALReceiptRecordEndPort {
    export interface Input {
        readonly ref: ALReceiptRecordRef;
        /** The open head's deadline: the command's context, so the entry of one head's end is one key. */
        readonly deadlineAtMs: number;
    }
}
