import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';

import type { RoomGuestRequest } from '@shared/api/room-guests/room-guest-seat.ts';
import { roomGuestTransportSessionId } from '../rallar-system/auth/credentials/room-guest-credential.ts';
import { groupStateGroupStorageKey } from '../rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import type { ObservedGroupAuthority } from '../rallar-system/group-state/persistence/aggregate/observed-group-authority.ts';
import { computeSha256CanonicalJson } from '../rallar-system/protocol/compute-sha256-canonical-json.ts';
import type { RuntimeStateObservation } from '../runtime-state/observation/runtime-state-observation.ts';
import type { PublicationMatch } from './game-publication-policy.ts';
import type { TemporaryGameService } from './temporary-game.ts';

export interface PublicationMatchRead {
    readonly match: PublicationMatch;
    readonly deadline: number;
    readonly expireAtTimestamp: number;
    readonly view: object;
    readonly guard: ObservedGroupAuthority;
    readonly observations: readonly RuntimeStateObservation[];
}

export async function readPublicationMatch(
    service: Pick<TemporaryGameService<never>, 'readPublication'>,
    ref: GroupRef,
    guest: RoomGuestRequest | null
): Promise<PublicationMatchRead | null> {
    const game = await service.readPublication(ref);
    if (!game || guest?.seatBinding) {
        return null;
    }
    const { snapshot, projection, now, guard, observations } = game;
    const { group } = snapshot;
    const { matchId, started, sessionIds, view } = projection;
    const members = snapshot.members.filter((member) => member.status === 'active' && member.role !== 'spectator');
    if (
        group.eventRoom || !group.temporaryPlayerRoom || group.expiresAtEpochMs === null ||
        sessionIds.length < 2 || sessionIds.length > 6 || members.length !== sessionIds.length ||
        new Set(sessionIds).size !== members.length || !matchId || !Number.isSafeInteger(started) || started > now ||
        members.some((member) => roomGuestAccessMode(group, member, now) !== 'room')
    ) {
        return null;
    }
    // Standalone guest seats survive a lost socket. A player can still withdraw during reconnect.
    const seats = await Promise.all(members.map(async (member) => ({
        member,
        sessionId: await roomGuestTransportSessionId(member.principalId)
    })));
    const host = seats.find((row) => row.member.role === 'owner' && row.member.principalId === group.ownerPrincipalId);
    if (
        !host || seats.some((row) => !sessionIds.includes(row.sessionId)) ||
        guest && !seats.some((row) => row.sessionId === guest.sessionId && row.member.principalId === guest.clientId)
    ) {
        return null;
    }
    const online = seats.every(({ sessionId, member }) =>
        readActiveGroupSessionRole(snapshot, sessionId, now) === member.role &&
        snapshot.activeSessions.some((row) => row.sessionId === sessionId && row.principalId === member.principalId)
    );
    const key = groupStateGroupStorageKey(ref);
    const occurrence = computeSha256CanonicalJson([
        key,
        matchId,
        started,
        sessionIds,
        host.sessionId,
        group.rosterVersion
    ]);
    const match = { key, occurrence, players: sessionIds, host: host.sessionId, online };
    const deadline = Math.min(game.deadline, ...members.map((member) => member.guestLease!.expiresAtEpochMs));
    return { match, deadline, expireAtTimestamp: group.expiresAtEpochMs, view, guard, observations };
}
