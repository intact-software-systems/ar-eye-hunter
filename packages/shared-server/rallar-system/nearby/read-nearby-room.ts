import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { isLiveRoomSession } from '@shared/api/group-presence/is-live-room-session.ts';
import { countGroupPlayers } from '@shared/api/group-spectating.ts';
import type { Group, GroupRef } from '@shared/api/group-types.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';

import { fenceRuntimeStateEntry } from '../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../auth/persistence/auth-storage-keys.ts';
import { isExactlyAdmitted } from '../group-state/mutation/aggregate/group-aggregate-mutation-policy.ts';
import { isGuestAdmissionGroup } from '../group-state/mutation/membership/group-guest-admission.ts';
import { assembleGroupStateSnapshot } from '../group-state/persistence/assemble-group-state-snapshot.ts';
import { GroupStateRepositoryInvariantCorruptionError } from '../group-state/persistence/group-state-persistence-contracts.ts';
import type { GroupPresenceSummaryStoredRead } from '../group-state/persistence/group-state-repository-reads.ts';
import {
    GROUPS_NAMESPACE,
    PRESENCE_ADMISSIONS_NAMESPACE,
    SESSIONS_NAMESPACE
} from '../group-state/persistence/group-state-runtime-namespaces.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import type { RoomEventAuthority } from '../room-events/room-event-authority.ts';
import type { RoomEventRepository } from '../room-events/room-event-repository.ts';

export interface NearbyRoomDependencies extends RoomEventAuthority.Dependencies {
    readonly events: Pick<RoomEventRepository, 'read'>;
}

export interface NearbyRoomIssuer {
    readonly roomRef: GroupRef;
    readonly principalId: string;
    readonly sessionId: string;
}

export interface NearbyRoomAuthority {
    readonly kind: 'room' | 'event';
    readonly validBeforeEpochMs: number;
    readonly available: boolean;
    readonly hostGeneration: string;
    readonly pending: readonly { readonly principalId: string; readonly stamp: string | null; }[];
    readonly fences: readonly RuntimeStateGuardedBatchEffect[];
}

export async function readNearbyRoom(
    dependencies: NearbyRoomDependencies,
    issuer: NearbyRoomIssuer,
    nowEpochMs: number
): Promise<NearbyRoomAuthority | null> {
    const { roomRef, principalId, sessionId } = issuer;
    const [session, read] = await Promise.all([
        dependencies.authSessions.findSessionBySessionIdEntry(sessionId),
        dependencies.groups.readPresenceSummaryEntries(roomRef)
    ]);
    const room = read.group;
    if (
        !session?.value.guestRoom || !isSameGroupRef(roomRef, session.value.guestRoom) ||
        session.value.clientId !== principalId || session.value.issuedAtEpochMs > nowEpochMs ||
        session.value.expiresAtEpochMs <= nowEpochMs || room?.value.ownerPrincipalId !== principalId
    ) {
        return null;
    }
    const host = read.members.find(({ value }) => value.principalId === principalId);
    const presence = read.presenceSessions.find(({ value }) => value.sessionId === sessionId);
    const admission = read.admissions.find(({ value }) => value.principalId === principalId);
    if (
        !host?.value.guestLease?.temporaryManager || host.value.role !== 'owner' ||
        roomGuestAccessMode(room.value, host.value, nowEpochMs) !== 'room' ||
        !presence || presence.value.disconnectedAtEpochMs !== null || presence.value.drainingAtEpochMs !== null ||
        !isLiveRoomSession(presence.value, nowEpochMs) ||
        !admission || !isExactlyAdmitted(admission.value, presence.value)
    ) {
        return null;
    }
    const deadline = await readAdvertisingDeadline(dependencies.events, room.value, nowEpochMs);
    if (deadline === null) {
        return null;
    }
    const hostLeases = [session.value, host.value.guestLease, presence.value];
    // Neither another player's join nor a heartbeat changes the host's consent.
    // A transfer away and back or a fresh connection must end it.
    return {
        kind: room.value.eventRoom ? 'event' : 'room',
        validBeforeEpochMs: Math.min(deadline, ...hostLeases.map((lease) => lease.expiresAtEpochMs)),
        pending: read.members.flatMap(({ value }) =>
            value.status === 'pending'
                ? [{ principalId: value.principalId, stamp: value.updated.requestId }]
                : []
        ),
        available: hasPlayerSeat(room.value, read, nowEpochMs),
        hostGeneration: computeSha256CanonicalJson({
            membershipRevision: host.entry.revision,
            generationId: presence.value.generationId,
            generationVersion: presence.value.generationVersion
        }),
        fences: [
            fenceRuntimeStateEntry(GROUPS_NAMESPACE, room.entry),
            fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, session.entry),
            fenceRuntimeStateEntry(SESSIONS_NAMESPACE, presence.entry),
            fenceRuntimeStateEntry(PRESENCE_ADMISSIONS_NAMESPACE, admission.entry)
        ]
    };
}

async function readAdvertisingDeadline(
    events: NearbyRoomDependencies['events'],
    room: Group,
    nowEpochMs: number
): Promise<number | null> {
    if (!isGuestAdmissionGroup(room)) {
        return null;
    }
    if (!room.eventRoom) {
        return room.expiresAtEpochMs;
    }
    const event = (await events.read(room))?.value;
    return event?.guestHosted === true && !event.closed && event.closesAt > nowEpochMs &&
            event.organizerId === room.ownerPrincipalId && !event.removed.includes(room.ownerPrincipalId)
        ? Math.min(event.closesAt, room.expiresAtEpochMs ?? event.closesAt)
        : null;
}

function hasPlayerSeat(group: Group, read: GroupPresenceSummaryStoredRead, nowEpochMs: number): boolean {
    const snapshot = assembleGroupStateSnapshot({
        group,
        members: read.members.map((member) => member.value),
        summary: read.current?.value,
        authoritativeSessions: read.presenceSessions.map((session) => session.value),
        publicationGrants: read.publicationGrants.map((grant) => grant.value),
        groupRevision: group.snapshotVersion,
        observedAtEpochMs: nowEpochMs,
        sessionLeaseFields: 'authoritative'
    }, (key, message) => new GroupStateRepositoryInvariantCorruptionError(key, message));
    return group.maxMembers === null || countGroupPlayers(snapshot) < group.maxMembers;
}
