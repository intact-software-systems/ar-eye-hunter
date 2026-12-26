import type { Group, GroupEventType, GroupMember } from '@shared/api/group-types.ts';
import { observeRoomDirectorMembership } from '@shared/api/room-directors/room-director-succession-presence.ts';

import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationDomainWrite,
    GroupMutationFacts,
    GroupMutationRead,
    GroupPublicationGrantEffect,
    GroupTopicSubscriptionDeleteEffect
} from '../group-mutation-contracts.ts';
import { GroupMutationRejectedError } from '../group-mutation-contracts.ts';
import { auditStamp, computeGroupMutationWriteResult, requireGroup } from '../group-mutation-result.ts';
import { isGuestAdmissionRequest } from '../membership/group-guest-admission.ts';
import { applyGuestMembershipChange } from '../membership/group-guest-governance.ts';
import { computeMemberPresenceAdmission } from '../presence/compute-group-presence-admission.ts';

export interface ComputeGroupMembershipWriteInput {
    /** Only issued after the enclosing event has accepted the assignment or departure. */
    readonly eventMembership?: {
        readonly organizerPlaying?: boolean;
        readonly departingPlayer?: GroupMember;
        readonly transport?: GroupMutationDomainWrite['guestTransportSession'];
    };
    readonly command: GroupMutationCommand;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly members: readonly GroupMember[];
    readonly eventType: GroupEventType;
    readonly publicationGrantEffects: readonly GroupPublicationGrantEffect[];
    readonly subscriptionEffects: readonly GroupTopicSubscriptionDeleteEffect[];
}

function computeMembershipGroup(
    input: ComputeGroupMembershipWriteInput,
    current: Group,
    privateRequest: boolean
): Group {
    const { command, eventMembership, read, facts, members, eventType } = input;
    const activeMemberCount = computeActiveMemberCount(current.activeMemberCount, read, members);
    const ownerPrincipalId = resolveOwnerPrincipalId(current, members, eventType);
    assertOwnerTransition(members, ownerPrincipalId);
    const metadata = members.reduce(
        (metadata, member) => observeRoomDirectorMembership(metadata, member, facts.attemptAtEpochMs),
        current.metadata
    );
    let group: Group = {
        ...current,
        ...(eventMembership?.organizerPlaying !== undefined && current.eventRoom &&
            { eventRoom: { ...current.eventRoom, organizerPlaying: eventMembership.organizerPlaying } }),
        metadata,
        metadataVersion: current.metadataVersion + Number(metadata !== current.metadata),
        activeMemberCount,
        ownerPrincipalId,
        snapshotVersion: current.snapshotVersion + 1,
        rosterVersion: current.rosterVersion + Number(!privateRequest),
        updated: privateRequest
            ? current.updated
            : auditStamp(command, facts, command.input.actorPrincipalId ?? undefined)
    };
    for (const member of members) {
        const previous = findKnownMember(read, member.principalId);
        if (previous) {
            group = applyGuestMembershipChange({ member, previous, group, input });
        }
    }
    return group;
}

export function computeGroupMembershipWrite(input: ComputeGroupMembershipWriteInput): GroupMutationComputed {
    const { command, eventMembership, read, facts, members, eventType, publicationGrantEffects, subscriptionEffects } =
        input;
    const stored = requireGroup(read, command.aggregateRef);
    const privateRequest = members.length === 1 && isGuestAdmissionRequest(stored.value, members[0]!);
    const group = computeMembershipGroup(input, stored.value, privateRequest);
    return computeGroupMutationWriteResult({
        eventGuestTransportSession: eventMembership?.transport,
        command,
        read,
        facts,
        guard: {
            kind: 'group',
            operation: 'update',
            value: group,
            expectedRevision: stored.entry.revision
        },
        members,
        initialPresenceSummary: null,
        presenceAdmission: !read.targetAdmission && privateRequest
            ? null
            : computeMemberPresenceAdmission({
                read,
                members: eventMembership?.departingPlayer ? [eventMembership.departingPlayer] : members,
                facts
            }),
        eventType: privateRequest ? 'group-updated' : eventType,
        lifecyclePolicy: null,
        presenceSummaryWork: 'enqueue',
        publicationGrantEffects,
        subscriptionEffects,
        subscriptionOutcome: null
    });
}

function computeActiveMemberCount(
    currentCount: number,
    read: GroupMutationRead,
    members: readonly GroupMember[]
): number {
    let activeMemberCount = currentCount;
    for (const member of members) {
        const previous = findKnownMember(read, member.principalId);
        const previousActive = previous?.status === 'active';
        const nextActive = member.status === 'active';
        if (previousActive !== nextActive) {
            activeMemberCount += nextActive ? 1 : -1;
        }
    }
    if (!Number.isSafeInteger(activeMemberCount) || activeMemberCount < 0) {
        throw new TypeError('Group activeMemberCount delta is invalid');
    }
    return activeMemberCount;
}

function resolveOwnerPrincipalId(
    group: Group,
    members: readonly GroupMember[],
    eventType: GroupEventType
): string {
    const promotedOwner = members.find(
        (member) => member.status === 'active' && member.role === 'owner'
    );
    const ownerPrincipalId = eventType === 'ownership-transferred'
        ? promotedOwner?.principalId
        : group.ownerPrincipalId;
    if (!ownerPrincipalId) {
        throw new TypeError('Group owner transition has no active owner');
    }
    return ownerPrincipalId;
}

function assertOwnerTransition(members: readonly GroupMember[], ownerPrincipalId: string): void {
    for (const member of members) {
        if (
            member.principalId === ownerPrincipalId &&
            (member.status !== 'active' || member.role !== 'owner')
        ) {
            throw new GroupMutationRejectedError('Cannot remove or demote the active group owner.');
        }
        if (
            member.status === 'active' &&
            member.role === 'owner' &&
            member.principalId !== ownerPrincipalId
        ) {
            throw new GroupMutationRejectedError(
                'Ownership can only change through a single guarded transfer.'
            );
        }
    }
}

export function findKnownMember(
    read: GroupMutationRead,
    principalId: string
): GroupMember | undefined {
    if (read.actorMember?.principalId === principalId) {
        return read.actorMember;
    }
    if (read.targetMember?.principalId === principalId) {
        return read.targetMember;
    }
    return undefined;
}
