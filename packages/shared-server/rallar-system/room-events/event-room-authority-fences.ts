import type { RuntimeStateGuardedBatchEffect } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { RuntimeStateWriteConflictError } from '../../runtime-state/optimistic-runtime-state-write.ts';
import type { GroupMutationComputedWrite } from '../group-state/mutation/group-mutation-contracts.ts';

/** A room write may already guard exactly the group or session that granted authority. Never advance that row twice. */
export function remainingAuthorityFences(fences: readonly RuntimeStateGuardedBatchEffect[], writes: readonly GroupMutationComputedWrite[]) {
    const rows = writes.flatMap(write => [write.persistence.guardedBatch.guard, ...write.persistence.guardedBatch.effects]);
    const unique: RuntimeStateGuardedBatchEffect[] = [];
    for (const fence of fences) {
        const overlapping = [...rows, ...unique].find(row => row.namespace === fence.namespace && row.key === fence.key);
        if (!overlapping) { unique.push(fence); continue; }
        // A claimed player may have no presence yet. The seat release already guards that admission's absence.
        if (fence.operation === 'insert' && overlapping.operation === 'insert') continue;
        if (!('expectedRevision' in overlapping) || !('expectedRevision' in fence) || overlapping.expectedRevision !== fence.expectedRevision ||
            ('expectedValue' in overlapping && 'expectedValue' in fence && overlapping.expectedValue !== fence.expectedValue)) {
            throw new RuntimeStateWriteConflictError();
        }
    }
    return unique;
}
