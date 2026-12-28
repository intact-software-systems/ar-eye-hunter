import type { GroupRef } from '@shared/api/group-types.ts';
import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';

import { computeMutationCommandDigest, decodeJsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { toGroupMutationEventId } from '../../group-mutation-authority.ts';
import type { GroupStateRepository } from '../../persistence/group-state-repository.ts';
import { GroupPolicyDeniedError } from '../../policy/group-policy-result.ts';
import { toPolicySnapshot } from '../aggregate/group-aggregate-mutation-policy.ts';
import {
    GroupMutationRejectedError,
    type GroupMutationCommand,
    type GroupMutationComputedWrite,
    type GroupMutationFacts,
    type GroupMutationRead
} from '../group-mutation-contracts.ts';
import { auditStamp } from '../group-mutation-result.ts';
import { readGroupMutation } from '../read/read-group-mutation.ts';
import { computeGroupMembershipWrite } from '../write/compute-group-membership-write.ts';
import { assertGroupAdmissionAllowed } from './compute-group-admission-mutation.ts';
import { computeMembershipSubscriptionEffects } from './compute-group-membership-mutation.ts';
import {
    assertGuestTransport,
    isGuestAdmissionGroup,
    isGuestAdmissionRequest,
    isGuestPrincipalId,
    type GroupGuestAdmission
} from './group-guest-admission.ts';
import {
    createJoinedGroupMember,
    groupMemberEventType,
    transitionGroupMemberLifecycle
} from './transition-group-member-lifecycle.ts';

export namespace GuestAdmissionChange {
    /** The enclosing AppInbox command verifies the visitor, consent and issuer in the same transaction. */
    export interface Input {
        readonly roomRef: GroupRef;
        readonly principalId: string;
        readonly displayName: string;
        readonly guestTransport: GroupGuestAdmission.Transport;
        readonly action: 'request' | 'approve' | 'decline' | 'cancel' | 'invite';
        readonly actor: { readonly principalId: string; readonly sessionId: string; } | null;
        /** Public, action-scoped digest. Never the visitor's proof or private binding. */
        readonly requestId: string;
        readonly expiresAtEpochMs: number;
        readonly nowEpochMs: number;
        readonly traceId: string;
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
    }

    export interface Read {
        readonly input: Input;
        readonly command: Extract<GroupMutationCommand, { operation: 'joinGroup' | 'acceptGroupInvite'; }>;
        readonly facts: GroupMutationFacts;
        readonly read: GroupMutationRead;
        readonly available: boolean;
    }
}

export async function readGuestAdmissionChange(
    groups: GroupStateRepository,
    input: GuestAdmissionChange.Input
): Promise<GuestAdmissionChange.Read> {
    const { roomRef, principalId, action, actor, requestId, nowEpochMs } = input;
    if (!isGuestPrincipalId(principalId) || !isRoomGuestDisplayName(input.displayName)) {
        throw new TypeError('A guest admission requires a scoped guest and display name.');
    }
    assertGuestTransport(input.guestTransport);
    const grant = action === 'approve' || action === 'invite';
    const command: GuestAdmissionChange.Read['command'] = {
        operation: 'joinGroup',
        aggregateRef: roomRef,
        targetPrincipalId: principalId,
        commandId: 'guest-entry:' + requestId,
        requestId,
        input: {
            actorPrincipalId: actor?.principalId ?? null,
            actorSessionId: actor?.sessionId ?? null,
            participation: 'player',
            reason: null,
            joinCode: null,
            inviteToken: null,
            ...(grant && { guestTransport: input.guestTransport, guestDisplayName: input.displayName })
        }
    };
    const { read } = await readGroupMutation({ repository: groups, command, authSessionId: null });
    const available = !!read.group &&
        await groups.isTemporaryGroupAvailable(read.group.value, nowEpochMs, read.group.entry.revision);
    const commandHash = computeMutationCommandDigest(decodeJsonWireValue(command, 'Guest admission'));
    const facts: GroupMutationFacts = {
        authenticatedAuthority: actor,
        internalAuthority: grant ? 'guest-redemption' : 'none',
        commandHash,
        eventId: toGroupMutationEventId(commandHash, nowEpochMs),
        serviceId: input.serviceId,
        nowEpochMs,
        attemptAtEpochMs: nowEpochMs,
        attemptCount: 1,
        traceId: input.traceId,
        expireAtEpochMs: nowEpochMs + input.finishedRetentionMs,
        resolvedJoinCode: null,
        joinCodeVerifier: null,
        capacity: { defaultMaxMembers: null }
    };
    return { input, command, facts, read, available };
}

export function computeGuestAdmissionChange(
    change: GuestAdmissionChange.Read
): GroupMutationComputedWrite | 'full' | 'unavailable' {
    const { input, command, read, facts } = change;
    if (!canChangeGuestAdmission(change)) {
        return 'unavailable';
    }
    const existing = read.targetMember;
    try {
        const audit = auditStamp(command, facts, input.actor?.principalId ?? input.principalId);
        const leaving = input.action === 'cancel' || input.action === 'decline';
        if (!leaving) {
            assertGroupAdmissionAllowed({
                snapshot: toPolicySnapshot(read, command.aggregateRef, facts.attemptAtEpochMs),
                targetPrincipalId: command.targetPrincipalId,
                read,
                facts
            });
        }
        const status = input.action === 'request' ? 'pending' : 'active';
        const member = leaving && existing
            ? transitionGroupMemberLifecycle({ ...existing, updated: audit }, 'left', audit)
            : createJoinedGroupMember({ command, existing: undefined, role: 'member', status, audit, facts });
        const computed = computeGroupMembershipWrite({
            command,
            read,
            facts,
            members: [
                member.status === 'active' ? member : { ...member, invitationExpiresAtEpochMs: input.expiresAtEpochMs }
            ],
            eventType: groupMemberEventType(member.status),
            publicationGrantEffects: [],
            subscriptionEffects: computeMembershipSubscriptionEffects(input.roomRef, read, member)
        });
        return computed.outcome === 'write' ? computed : 'unavailable';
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

function canChangeGuestAdmission({ available, input, read }: GuestAdmissionChange.Read): boolean {
    const group = read.group?.value;
    if (
        !available || !group || read.idempotency || !Number.isSafeInteger(input.expiresAtEpochMs) ||
        input.expiresAtEpochMs <= input.nowEpochMs ||
        !isGuestAdmissionGroup(group, input.action === 'invite' ? 'invite' : 'nearby')
    ) {
        return false;
    }
    const existing = read.targetMember;
    if (!existing) {
        return input.action === 'request' || input.action === 'invite';
    }
    if (!isGuestAdmissionRequest(group, existing) || existing.role !== 'member') {
        return false;
    }
    switch (input.action) {
        case 'request':
        case 'invite':
            return true;
        case 'approve':
        case 'cancel':
        case 'decline':
            return existing.status === 'pending' && existing.invitationExpiresAtEpochMs > input.nowEpochMs;
    }
}
