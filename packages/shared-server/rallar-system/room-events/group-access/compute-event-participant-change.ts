import type { Group, GroupMember } from '@shared/api/group-types.ts';

import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationDomainWrite,
    GroupMutationFacts
} from '../../group-state/mutation/group-mutation-contracts.ts';
import {
    computeDepartureGrantEffects,
    computeMembershipSubscriptionEffects
} from '../../group-state/mutation/membership/compute-group-membership-mutation.ts';
import { createUpsertGroupMember } from '../../group-state/mutation/membership/transition-group-member-lifecycle.ts';
import { computeMemberPresenceAdmission } from '../../group-state/mutation/presence/compute-group-presence-admission.ts';
import { computeGroupMembershipWrite } from '../../group-state/mutation/write/compute-group-membership-write.ts';
import type { RoomChange, RoomChangeRead } from './compute-event-room-change.ts';
import { eventParticipantLease } from './event-participant-lease.ts';
import type { EventRoomAccessEffects } from './event-room-access-effects.ts';
import { publishEventGroup } from './publish-event-group.ts';

export function computeEventParticipantChange(
    input: EventRoomAccessEffects.Input,
    change: Extract<RoomChange, { principal: string; }>,
    data: RoomChangeRead
): GroupMutationComputed | null {
    const { command, read, facts } = data;
    const stored = read.group?.value;
    const binding = stored?.eventRoom;
    if (command.operation !== 'upsertMember' || !binding) {
        throw new TypeError('Invalid event participant change.');
    }
    const courtOwner = change.principal === stored.ownerPrincipalId && stored.groupId !== binding.lobbyGroupId;
    const guestCourtOwner = courtOwner && input.after.guestHosted &&
        (change.kind === 'admit' ? input.actorGuestLease !== undefined : read.targetMember?.guestLease !== undefined);
    if (courtOwner && !guestCourtOwner) {
        return computeCourtOrganizerChange(change, data, {
            ...stored,
            eventRoom: { ...binding, organizerPlaying: change.kind === 'admit' }
        });
    }
    if (change.kind === 'release' && read.targetMember?.status !== 'active') {
        return null;
    }
    if (change.kind === 'remove' && read.targetMember?.status === 'banned') {
        return null;
    }
    const status = change.kind === 'admit' ? 'active' : change.kind === 'release' ? 'left' : 'banned';
    const base = createUpsertGroupMember({
        command,
        facts,
        existing: read.targetMember ?? undefined,
        role: guestCourtOwner ? 'owner' : 'member',
        status: guestCourtOwner ? 'active' : status,
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null
    });
    const { lease, transport } = eventParticipantLease(input, change, data);
    const { guestLease: _previousLease, ...administrativeOwner } = base;
    const member = lease
        ? { ...base, guestLease: { ...lease, ...(guestCourtOwner && { temporaryManager: true as const }) } }
        : guestCourtOwner
        ? administrativeOwner
        : base;
    const departingPlayer = guestCourtOwner && change.kind === 'release'
        ? toDepartedOwner(command, facts, base)
        : undefined;
    return computeGroupMembershipWrite({
        command,
        read,
        facts,
        members: [member],
        eventMembership: {
            ...(guestCourtOwner && { organizerPlaying: change.kind === 'admit', departingPlayer }),
            transport: toGuestTransportSession(data, change.principal, { lease, transport })
        },
        eventType: status === 'active' ? 'member-joined' : status === 'left' ? 'member-left' : 'member-banned',
        publicationGrantEffects: computeDepartureGrantEffects(read, departingPlayer ?? member),
        subscriptionEffects: computeMembershipSubscriptionEffects(data.ref, read, departingPlayer ?? member)
    });
}

/** The organizer retains ownership, but releasing its playing seat ends its stay as a player and its court sessions. */
function computeCourtOrganizerChange(
    change: Extract<RoomChange, { principal: string; }>,
    data: RoomChangeRead,
    group: Group
): GroupMutationComputed {
    const { command, read, facts } = data;
    if (change.kind === 'admit') {
        return publishEventGroup(data, group);
    }
    if (!read.targetMember || command.operation !== 'upsertMember') {
        throw new TypeError('Event court organizer is missing.');
    }
    const departed = toDepartedOwner(command, facts, read.targetMember);
    return publishEventGroup(data, group, {
        members: [{ ...read.targetMember, updated: departed.updated }],
        presenceAdmission: computeMemberPresenceAdmission({ read, facts, members: [departed] }),
        publicationGrantEffects: computeDepartureGrantEffects(read, departed),
        subscriptionEffects: computeMembershipSubscriptionEffects(data.ref, read, departed)
    });
}

/** The owner as a player who has left. The stored owner stays active. */
function toDepartedOwner(
    command: Extract<GroupMutationCommand, { operation: 'upsertMember'; }>,
    facts: GroupMutationFacts,
    existing: GroupMember
): GroupMember {
    return createUpsertGroupMember({
        command,
        facts,
        existing,
        role: 'owner',
        status: 'left',
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null
    });
}

function toGuestTransportSession(
    { ref }: RoomChangeRead,
    principalId: string,
    { lease, transport }: ReturnType<typeof eventParticipantLease>
): GroupMutationDomainWrite['guestTransportSession'] {
    return lease && transport
        ? {
            ...transport,
            guestRoom: ref,
            clientId: principalId,
            username: principalId,
            issuedAtEpochMs: lease.admittedAtEpochMs,
            expiresAtEpochMs: lease.expiresAtEpochMs
        }
        : undefined;
}
