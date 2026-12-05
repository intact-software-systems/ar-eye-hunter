import type { GroupMutationComputed } from './group-mutation-contracts.ts';

export type CommittableGroupMutationComputed = Exclude<
    GroupMutationComputed,
    { outcome: 'idempotency-conflict' | 'rejected'; }
>;

/** A computed mutation its handler commits: a write, a replay or a no-op, never a rejection or an idempotency conflict. */
export function isCommittableGroupMutation(
    computed: GroupMutationComputed
): computed is CommittableGroupMutationComputed {
    return computed.outcome !== 'idempotency-conflict' && computed.outcome !== 'rejected';
}
