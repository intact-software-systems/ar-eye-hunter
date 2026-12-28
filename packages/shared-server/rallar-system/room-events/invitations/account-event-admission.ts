import type { GroupRef } from '@shared/api/group-types.ts';

import type { AuthSessionPersistence } from '../../auth/persistence/auth-session-persistence.ts';
import {
    createGroupMutationAuthorityProof,
    GroupMutationAuthorizationError,
    mutationDescriptor
} from '../../group-state/group-mutation-authority.ts';
import type { GroupStateService } from '../../group-state/group-state-service-contracts.ts';
import {
    GroupMutationRejectedError,
    type GroupMutationComputedWrite
} from '../../group-state/mutation/group-mutation-contracts.ts';
import {
    computeGroupMutation,
    type GroupMutationInput
} from '../../group-state/mutation/orchestration/compute-group-mutation.ts';
import { toGroupMutationAttemptFacts } from '../../group-state/mutation/to-group-mutation-attempt-facts.ts';
import { GroupPolicyDeniedError } from '../../group-state/policy/group-policy-result.ts';

export namespace AccountEventAdmission {
    export interface Dependencies {
        readonly mutations: Pick<GroupStateService, 'captureAppInboxMutationIngress' | 'read'>;
        readonly authSessions: Pick<AuthSessionPersistence, 'findSessionBySessionIdEntry'>;
    }

    export interface Input {
        readonly roomRef: GroupRef;
        readonly principalId: string;
        readonly sessionId: string;
        readonly requestId: string;
        readonly traceId: string;
        readonly nowEpochMs: number;
    }
}

/** The invitation transaction authenticates the claimant and fences this session through commit. */
export async function readAccountEventAdmission(
    { mutations, authSessions }: AccountEventAdmission.Dependencies,
    input: AccountEventAdmission.Input
): Promise<GroupMutationInput | null> {
    const { principalId, sessionId, requestId, roomRef, nowEpochMs, traceId } = input;
    const session = (await authSessions.findSessionBySessionIdEntry(sessionId))?.value;
    if (!session || session.guestRoom || session.clientId !== principalId || session.issuedAtEpochMs > nowEpochMs) {
        return null;
    }
    const descriptor = mutationDescriptor({
        operation: 'joinGroup',
        scope: { applicationId: roomRef.applicationId, workspaceId: roomRef.workspaceId },
        groupId: roomRef.groupId,
        request: { requestId, actorPrincipalId: principalId, actorSessionId: sessionId, participation: 'player' }
    });
    const proof = await createGroupMutationAuthorityProof(session, descriptor);
    const ingress = await mutations.captureAppInboxMutationIngress(descriptor, proof);
    const facts = toGroupMutationAttemptFacts({
        ingressFacts: ingress.facts,
        attemptCount: 1,
        laneNowEpochMs: nowEpochMs,
        traceId
    });
    try {
        const read = await mutations.read({ ...ingress, facts });
        return { command: ingress.command, facts, read };
    }
    catch (error) {
        if (error instanceof GroupMutationAuthorizationError || error instanceof GroupMutationRejectedError) {
            return null;
        }
        throw error;
    }
}

/** Call only after checking the collective consent, live rosters and destination organizer. */
export function computeAccountEventAdmission(
    input: GroupMutationInput | null
): GroupMutationComputedWrite | 'full' | 'unavailable' {
    if (!input || input.command.operation !== 'joinGroup') {
        return 'unavailable';
    }
    try {
        const result = computeGroupMutation({ ...input, verifiedEventInvitation: true });
        return result.outcome === 'write' ? result : 'unavailable';
    }
    catch (error) {
        if (error instanceof GroupPolicyDeniedError) {
            return error.denial.code === 'group-full' ? 'full' : 'unavailable';
        }
        if (error instanceof GroupMutationRejectedError) {
            return 'unavailable';
        }
        throw error;
    }
}
