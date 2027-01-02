import { settleAllInOrder } from '@shared/resilience/settle-all-in-order.ts';

import { isPostgresFailedTransactionRefusal } from './postgres-failure.ts';

/**
 * Starts every write in order without waiting for the one before, so their first statements run in that order and share
 * round trips. It returns or fails once all have settled, so none sends a statement after the transaction ended. A
 * failure is the first one in order that the transaction did not already refuse because of another.
 */
export async function writeTogetherInPSqlTransaction<Computed, Written>(
    computed: readonly Computed[],
    write: (computed: Computed) => Promise<Written>
): Promise<void> {
    await settleAllInOrder(
        computed.map(write),
        (failure) => !isPostgresFailedTransactionRefusal(failure)
    );
}
