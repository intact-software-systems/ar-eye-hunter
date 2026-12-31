import { countGroupPlayers } from '@shared/api/group-spectating.ts';
import type { GroupMember, GroupRef } from '@shared/api/group-types.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';

import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { GroupStateRepository } from '../../group-state/persistence/group-state-repository.ts';
import { GROUPS_NAMESPACE } from '../../group-state/persistence/group-state-runtime-namespaces.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { ROOM_EVENTS_NAMESPACE, type RoomEventRepository } from '../room-event-repository.ts';

export interface InvitationAuthorityDependencies {
    readonly groups: GroupStateRepository;
    readonly events: Pick<RoomEventRepository, 'read'>;
}

export interface GuestPartyAuthority {
    readonly leader: string;
    readonly validBeforeEpochMs: number;
    readonly revision: string;
    readonly members: readonly string[];
    readonly label: string;
    readonly fences: readonly RuntimeStateGuardedBatchEffect[];
}

export interface InvitationEventAuthority {
    readonly organizer: string;
    readonly validBeforeEpochMs: number;
    readonly revision: string;
    readonly guestHosted: boolean;
    readonly title: string;
    readonly available: number | null;
    readonly stored: RoomEvent;
    readonly admitted: readonly string[];
    readonly removedClaims: readonly string[];
    readonly removed: readonly string[];
    readonly fences: readonly RuntimeStateGuardedBatchEffect[];
}

export async function readGuestParty(
    { groups }: InvitationAuthorityDependencies,
    roomRef: GroupRef,
    now: number
): Promise<GuestPartyAuthority | null> {
    const room = await groups.readSnapshotWithAuthorityGuard(roomRef);
    if (!room) {
        return null;
    }
    const { snapshot, authorityGuard } = room;
    const { group } = snapshot;
    if (!group.temporaryPlayerRoom || group.eventRoom) {
        return null;
    }
    const deadline = await groups.readTemporaryGroupDeadline({
        group,
        now,
        expectedRevision: authorityGuard.entry.revision,
        event: undefined
    });
    if (deadline === null) {
        return null;
    }
    const roster = snapshot.members.filter((member) => roomGuestAccessMode(group, member, now) === 'room');
    const leader = roster.find((member) => member.principalId === group.ownerPrincipalId);
    if (!leader?.guestLease?.temporaryManager) {
        return null;
    }
    const members = roster.map((member) => member.principalId).sort();
    // Roster changes survive a leave and return. Heartbeats and same-value transaction fences do not change consent.
    return {
        leader: leader.principalId,
        validBeforeEpochMs: Math.min(deadline, ...roster.map((member) => member.guestLease!.expiresAtEpochMs)),
        revision: computeSha256CanonicalJson({
            members,
            rosterVersion: group.rosterVersion,
            manager: managerTerm(leader)
        }),
        members,
        label: group.displayName,
        fences: [fenceRuntimeStateEntry(GROUPS_NAMESPACE, authorityGuard.entry)]
    };
}

export async function readInvitationEvent(
    { groups, events }: InvitationAuthorityDependencies,
    lobby: GroupRef,
    now: number
): Promise<InvitationEventAuthority | null> {
    const [room, event] = await Promise.all([groups.readSnapshotWithAuthorityGuard(lobby), events.read(lobby)]);
    if (!room || !event) {
        return null;
    }
    const { snapshot, authorityGuard } = room;
    const { group } = snapshot;
    const { organizerId, removed, guestHosted } = event.value;
    if (
        group.eventRoom?.lobbyGroupId !== lobby.groupId || group.eventRoom.guestHosted !== guestHosted ||
        group.ownerPrincipalId !== organizerId || removed.includes(organizerId)
    ) {
        return null;
    }
    const deadline = await groups.readTemporaryGroupDeadline({
        group,
        now,
        expectedRevision: authorityGuard.entry.revision,
        event: event.value
    });
    if (deadline === null) {
        return null;
    }
    const organizer = snapshot.members.find((member) => member.principalId === organizerId);
    if (
        !organizer || (guestHosted
            ? !organizer.guestLease?.temporaryManager || roomGuestAccessMode(group, organizer, now) !== 'room'
            : organizer.guestLease)
    ) {
        return null;
    }
    const active = snapshot.members.filter((member) => member.status === 'active');
    const admitted = new Set(active.map((member) => member.principalId));
    const claims = event.value.guestClaims ?? [];
    return {
        organizer: organizerId,
        validBeforeEpochMs: Math.min(deadline, organizer.guestLease?.expiresAtEpochMs ?? deadline),
        revision: organizerRevision(organizer),
        guestHosted: guestHosted === true,
        title: group.displayName,
        available: group.maxMembers === null ? null : Math.max(0, group.maxMembers - countGroupPlayers(snapshot)),
        stored: event.value,
        admitted: guestHosted
            ? claims.filter(({ principalId }) => admitted.has(principalId)).map(({ claim }) => claim)
            : active.filter((member) => !member.guestLease).map((member) => member.principalId),
        removedClaims: claims.filter(({ principalId }) => removed.includes(principalId)).map(({ claim }) => claim),
        removed,
        fences: [
            fenceRuntimeStateEntry(GROUPS_NAMESPACE, authorityGuard.entry),
            fenceRuntimeStateEntry(ROOM_EVENTS_NAMESPACE, event.entry)
        ]
    };
}

export function organizerRevision(organizer: GroupMember): string {
    return computeSha256CanonicalJson(managerTerm(organizer));
}

// On handover the event writes a new owner stamp tied to its revision, even if the clock did not advance.
function managerTerm(owner: GroupMember) {
    return { principalId: owner.principalId, atEpochMs: owner.updated.atEpochMs, requestId: owner.updated.requestId };
}
