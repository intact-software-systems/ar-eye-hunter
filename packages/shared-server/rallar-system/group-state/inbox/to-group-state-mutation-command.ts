import type { AppInboxCommandAttempt } from '../../app-inbox/app-inbox-contracts.ts';
import type { GroupMutationIngress, GroupStateMutationCommand } from '../group-state-service-contracts.ts';
import { toGroupMutationAttemptFacts } from '../mutation/to-group-mutation-attempt-facts.ts';

/** One attempt's command: the ingress its enqueue captured, with the attempt's own count, trace and instant. */
export function toGroupStateMutationCommand(
    ingress: GroupMutationIngress,
    attempt: AppInboxCommandAttempt,
    laneNowEpochMs: number
): GroupStateMutationCommand {
    return {
        authorityProof: ingress.authorityProof,
        descriptor: ingress.descriptor,
        command: ingress.command,
        facts: toGroupMutationAttemptFacts({
            ingressFacts: ingress.facts,
            attemptCount: attempt.attemptCount,
            laneNowEpochMs,
            traceId: attempt.traceId
        })
    };
}
