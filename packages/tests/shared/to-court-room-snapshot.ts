import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { createActiveGroupMemberFixture } from '../shared-web/authoritative-group-fixtures.ts';

export const COURT_MATCH_ID = 'match-1';

/** The snapshot as a court room of an event: its members are the players of a full court, and a member that never connects owns it. */
export function toCourtRoomSnapshot(snapshot: GroupSnapshot, minimumPlayers?: number): GroupSnapshot {
    const { applicationId, workspaceId, groupId } = snapshot.group;
    const room = { applicationId, workspaceId, groupId };
    const lobby = { applicationId: 'night', workspaceId, groupId: 'lobby' };
    const owner = createActiveGroupMemberFixture({ ...room, principalId: 'court-owner', role: 'owner', actorPrincipalId: 'court-owner' });
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            ownerPrincipalId: owner.principalId,
            maxMembers: snapshot.members.length,
            activeMemberCount: snapshot.members.length + 1,
            expiresAtEpochMs: snapshot.group.expiresAtEpochMs ?? Number.MAX_SAFE_INTEGER,
            eventRoom: {
                lobbyGroupId: lobby.groupId,
                guestHosted: true,
                organizerPlaying: false,
                emptyReturnWindowMs: 60_000,
                destination: {
                    lobby,
                    room,
                    courtId: 'court-1',
                    occurrence: 1,
                    matchId: COURT_MATCH_ID,
                    activity: 'board',
                    ...(minimumPlayers !== undefined && { minimumPlayers }),
                    returnUrl: 'https://night.test/'
                }
            }
        },
        members: [...snapshot.members.map((member) => ({ ...member, role: 'member' as const })), owner],
        memberCount: snapshot.members.length + 1
    };
}
