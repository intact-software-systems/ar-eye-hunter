import type { ClientMutationComputed } from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';
import { computeClientMutation } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-mutation.ts';
import type { ClientMutationAssertionInput } from '@shared-server/rallar-system/client-state/mutation/result-validation/assert-client-mutation.ts';
import { assertClientMutationInvariants } from '@shared-server/rallar-system/client-state/mutation/result-validation/assert-client-mutation.ts';
import { ClientMutationRejectedError } from '@shared-server/rallar-system/client-state/validation/client-mutation-rejection.ts';
import { validateComputedProjection } from '@shared-server/rallar-system/computed-data-validation.ts';

/**
 * The client-mutation slice of the AppInbox operation validation: a complete recompute compared exactly, then the
 * identity and guard invariants. Production validates the whole operation; tests that hold only a mutation use this.
 * The recompute is made from the command and read alone, except for a mutation that needs more than both: an
 * authorised WebSocket connect is recomputed by its caller, with the ticket.
 */
export function assertClientMutationMatchesRecompute(
    input: ClientMutationAssertionInput,
    recomputed: ClientMutationComputed = computeClientMutation({ command: input.command, read: input.read })
): void {
    const issue = validateComputedProjection(
        recomputed,
        input.computed,
        'Client mutation computed'
    )[0];
    if (issue) {
        throw new ClientMutationRejectedError(issue.message);
    }
    assertClientMutationInvariants(input);
}
