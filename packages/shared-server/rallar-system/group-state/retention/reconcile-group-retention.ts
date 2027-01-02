import { readGroupRetentionState } from '@shared/api/group-retention.ts';
import { toCanonicalGroupRef, type Group } from '@shared/api/group-types.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startDrainableRepeating } from '@shared/resilience/timing/start-drainable-repeating.ts';

import type { GroupStateRepository } from '../persistence/group-state-repository.ts';
import type { GroupRetentionService } from './group-retention-service.ts';
import { isGroupRetirementDue } from './is-group-retirement-due.ts';

export interface StartGroupRetentionReconciliationInput {
    readonly repository: Pick<GroupStateRepository, 'listGroupsPage' | 'listPurgeDueGroups'>;
    readonly enqueue: (command: GroupRetentionService.Command) => Promise<void>;
    readonly timers: Timers;
    readonly now: () => number;
    readonly onFailure: (error: Error) => void;
    readonly intervalMs: number;
    readonly pageSize: number;
}

interface RetentionScanCursor {
    afterKey: string | null;
}

/** The rooms past their purge time and one page of all rooms per run, both bounded; stop cancels the next run and drains the current one before returning. */
export function startGroupRetentionReconciliation(input: StartGroupRetentionReconciliationInput): () => Promise<void> {
    if (!Number.isSafeInteger(input.pageSize) || input.pageSize < 1 || input.pageSize > 500) {
        throw new TypeError('Retention page size must be an integer from 1 through 500');
    }
    const cursor: RetentionScanCursor = { afterKey: null };
    return startDrainableRepeating({
        timers: input.timers,
        intervalMs: input.intervalMs,
        firstRun: 'after-interval',
        retryBackoff: { baseMs: input.intervalMs, maxMs: input.intervalMs * 4 },
        onFailure: input.onFailure,
        run: (stopping) => reconcileGroupRetention(input, cursor, stopping)
    });
}

async function reconcileGroupRetention(
    input: StartGroupRetentionReconciliationInput,
    cursor: RetentionScanCursor,
    stopping: AbortSignal
): Promise<void> {
    const nowEpochMs = input.now();
    const [purgeDue, page] = await Promise.all([
        input.repository.listPurgeDueGroups(nowEpochMs, input.pageSize),
        input.repository.listGroupsPage({
            limit: input.pageSize,
            ...(cursor.afterKey === null ? {} : { afterKey: cursor.afterKey })
        })
    ]);
    // Every process names the same command for a room and interval, so the inbox keeps one of them.
    const observedAtEpochMs = nowEpochMs - nowEpochMs % input.intervalMs;
    const requestId = `retention-scan-${observedAtEpochMs}`;
    for (const group of [...purgeDue, ...page.groups]) {
        if (stopping.aborted) {
            return;
        }
        if (mayGroupRetentionBeDue(group, nowEpochMs)) {
            await input.enqueue({ groupRef: toCanonicalGroupRef(group), requestId, observedAtEpochMs });
        }
    }
    cursor.afterKey = page.nextKey;
}

/** An active temporary room's row does not say whether someone is present, so only its command can tell. */
function mayGroupRetentionBeDue(group: Group, nowEpochMs: number): boolean {
    return isGroupRetirementDue(group, nowEpochMs) ||
        (group.status === 'active' && readGroupRetentionState(group.metadata) !== null);
}
