import type {
    GroupLifecycleState,
    GroupPreActivationAppData
} from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupPolicyResult } from '@shared/api/group-policy-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import {
    denyUnlessActiveGroupMember,
    findGroupMember,
    isLiveGroupPresenceSession,
    requireActiveGroup
} from './group-policy-primitives.ts';
import { denyGroupPolicy, GROUP_POLICY_ALLOWED, type GroupPolicyActor } from './group-policy-result.ts';

/**
 * Whether `blocked-until-active` blocks application data in each stage. The
 * accepted layout continues carrying application data while it reconfigures
 * or reconnects (product decision 25).
 */
const PRE_ACTIVATION_DATA_BLOCKS: Readonly<Record<GroupLifecycleState, boolean>> = {
    dormant: true,
    forming: true,
    planned: true,
    connecting: true,
    active: false,
    reconfiguring: false,
    reconnecting: false
};

/**
 * Fails closed: a stage the registry does not know blocks rather than flows,
 * because this is the one stage table whose miss would otherwise open a gate.
 */
export function blocksGroupPreActivationData(lifecycleState: GroupLifecycleState): boolean {
    return PRE_ACTIVATION_DATA_BLOCKS[lifecycleState] ?? true;
}

export interface CanSendGroupMessageInput {
    readonly snapshot: GroupSnapshot;
    readonly actor: GroupPolicyActor;
    readonly senderSessionId: string;
    readonly minSnapshotVersion?: number;
    readonly nowEpochMs?: number;
    readonly preActivationAppData?: GroupPreActivationAppData;
    /** Set only by the trusted protocol validator for an exact read-only sync request. */
    readonly readOnlyRequest?: boolean;
    /**
     * Set only for the live path's resend of a message: the member its first hand-on admitted the sender as. That
     * member is judged as an active, non-spectator member of an open room, whether or not its session is still live.
     */
    readonly resendSenderPrincipalId?: string;
}

export function canSendGroupMessage(
    input: CanSendGroupMessageInput
): GroupPolicyResult {
    if (
        input.minSnapshotVersion !== undefined &&
        input.snapshot.group.snapshotVersion < input.minSnapshotVersion
    ) {
        return denyGroupPolicy('group-policy-denied', 'Group snapshot is not fresh enough.');
    }
    const lifecycleDenial = requireActiveGroup(input.snapshot.group, input.nowEpochMs);
    if (lifecycleDenial) {
        return lifecycleDenial;
    }
    const principalId = input.resendSenderPrincipalId ?? resolveLiveSenderPrincipalId(input);
    if (!principalId) {
        return denyGroupPolicy(
            'member-not-active',
            'A live active group session is required to send group messages.'
        );
    }
    const memberDenial = denyUnlessActiveGroupMember(
        findGroupMember(input.snapshot, principalId)
    );
    if (memberDenial) {
        return memberDenial;
    }
    if (findGroupMember(input.snapshot, principalId)?.role === 'spectator' && input.readOnlyRequest !== true) {
        return denyGroupPolicy('forbidden-role', 'Spectators cannot send application data.');
    }
    if (
        input.preActivationAppData === 'blocked-until-active' &&
        blocksGroupPreActivationData(input.snapshot.group.lifecycleState)
    ) {
        return denyGroupPolicy(
            'group-data-blocked-until-active',
            'Application data is blocked until the group activates.'
        );
    }
    return GROUP_POLICY_ALLOWED;
}

/** The principal of the sender's live session in the room; nothing when it has none, or it is another principal's. */
function resolveLiveSenderPrincipalId(input: CanSendGroupMessageInput): string | undefined {
    const liveSession = input.snapshot.activeSessions.find(
        (session) =>
            session.sessionId === input.senderSessionId &&
            isLiveGroupPresenceSession(session, input.nowEpochMs)
    );
    const principalId = input.actor.principalId ?? liveSession?.principalId;
    return liveSession && principalId && liveSession.principalId === principalId ? principalId : undefined;
}
