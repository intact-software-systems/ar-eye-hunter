import type { GroupPolicyResult } from '@shared/api/group-policy-types.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import type { CanJoinGroupInput } from './group-membership-admission-policy.ts';
import { denyForBlockedGroupMember, findGroupMember } from './group-policy-primitives.ts';
import { denyGroupPolicy, GROUP_POLICY_ALLOWED } from './group-policy-result.ts';

/** Shared by immediate admission and advance reservations; this does not admit membership. */
export function canUseGroupAdmissionCredentials(input: CanJoinGroupInput): GroupPolicyResult {
    const member = input.actor.principalId ? findGroupMember(input.snapshot, input.actor.principalId) : undefined;
    const blocked = denyForBlockedGroupMember(member);
    if (blocked) {
        return blocked;
    }
    // Credentials authorize admission; they do not revoke existing membership.
    if (
        member?.status === 'active' ||
        (input.guestBooking && readGroupSessionSchedule(input.snapshot.group.metadata)?.guestBooking)
    ) {
        return GROUP_POLICY_ALLOWED;
    }
    switch (input.snapshot.group.joinMode) {
        case 'open':
            return GROUP_POLICY_ALLOWED;
        case 'invite-only':
            return canUseInvite(input, member);
        case 'code':
            return canUseJoinCode(input);
    }
}

function canUseInvite(
    input: CanJoinGroupInput,
    member: GroupMember | undefined
): GroupPolicyResult {
    if (member?.status !== 'invited') {
        return denyGroupPolicy('group-invite-required', 'A valid invite is required to join.');
    }
    if (
        member.invitationExpiresAtEpochMs !== null &&
        input.nowEpochMs !== undefined &&
        member.invitationExpiresAtEpochMs <= input.nowEpochMs
    ) {
        return denyGroupPolicy('group-invite-expired', 'Group invite has expired.');
    }
    return GROUP_POLICY_ALLOWED;
}

function canUseJoinCode(input: CanJoinGroupInput): GroupPolicyResult {
    if (!input.joinCode) {
        return denyGroupPolicy('group-code-required', 'A join code is required to join.');
    }
    if (
        input.joinCodeExpiresAtEpochMs !== undefined &&
        input.nowEpochMs !== undefined &&
        input.joinCodeExpiresAtEpochMs <= input.nowEpochMs
    ) {
        return denyGroupPolicy('group-code-invalid', 'Join code is invalid.');
    }
    if (
        input.expectedJoinCodeVerifier !== undefined &&
        input.joinCodeVerifier !== input.expectedJoinCodeVerifier
    ) {
        return denyGroupPolicy('group-code-invalid', 'Join code is invalid.');
    }
    return GROUP_POLICY_ALLOWED;
}
