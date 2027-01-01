import type { AdminOperationsDirectMessageCounts } from '@shared/api/admin-operations-types.ts';

/** What a process did with the direct messages of one kind between two reads of its counts. */
export function computeDirectMessageCountsSince(
    after: AdminOperationsDirectMessageCounts,
    before: AdminOperationsDirectMessageCounts
): AdminOperationsDirectMessageCounts {
    const dropped = Object.fromEntries(
        Object.entries(after.dropped).map(([reason, count]) => [
            reason,
            count - before.dropped[reason as keyof AdminOperationsDirectMessageCounts['dropped']]
        ])
    ) as AdminOperationsDirectMessageCounts['dropped'];
    return {
        accepted: after.accepted - before.accepted,
        received: after.received - before.received,
        written: after.written - before.written,
        forwarded: after.forwarded - before.forwarded,
        notHere: after.notHere - before.notHere,
        dropped,
        // What waits is of the moment it was read at.
        waiting: after.waiting
    };
}
