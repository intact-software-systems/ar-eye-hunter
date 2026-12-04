import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { Group } from '@shared/api/group-types.ts';
import { allocateLobbyPlaces } from '@shared/api/room-lobbies/room-lobby-allocation.ts';
import type { RoomLobby } from '@shared/api/room-lobbies/room-lobby.ts';
import type { GroupMutationCommand } from '../mutation/group-mutation-contracts.ts';

interface GroupLobbyUpdate {
    readonly input: Extract<GroupMutationCommand, { operation: 'updateGroup'; }>['input'];
    readonly group: Group;
    readonly roster: RoomLobby | undefined;
}

export function groupLobbyUpdateRefusal({ input, group, roster }: GroupLobbyUpdate): string | null {
    const change = input.roomLobby;
    if (!change) {
        return null;
    }
    const hasOtherEdits = Object.entries(input).some(([key, value]) =>
        value != null && !['roomLobby', 'actorPrincipalId', 'actorSessionId', 'reason'].includes(key)
    );
    if (hasOtherEdits) {
        return 'A room lobby change must be a separate update.';
    }
    if ((change.operation === 'release' || change.operation === 'wait') && !input.actorPrincipalId) {
        return 'Releasing a seat requires its account.';
    }
    if (change.operation === 'wait') {
        if (readGroupSessionSchedule(group.metadata)?.liveStandby) {
            return 'Use scheduled standby to wait for this room.';
        }
        if (!roster) {
            return 'This room has no lobby queue.';
        }
    }
    return null;
}

interface LobbyParticipation {
    readonly operation: 'wait' | 'release';
    readonly roster: RoomLobby | undefined;
    readonly principalId: string | null;
    readonly nowEpochMs: number;
}

export function decideLobbyParticipation(
    { operation, roster, principalId, nowEpochMs }: LobbyParticipation
): 'unchanged' | 'registration-closed' | 'changed' {
    // A delayed expiry delivery may leave an old offer or waiter in storage. A new wait observes the current places.
    const places = roster && operation === 'wait'
        ? allocateLobbyPlaces(roster, nowEpochMs, roster.revision + 1)
        : roster;
    const committed = places?.seats.some((seat) => seat.principalId === principalId) ||
        places?.waiters.some((waiter) => waiter.principalId === principalId);
    if (operation === 'wait' ? committed : !committed) {
        return 'unchanged';
    }
    if (operation === 'wait' && places?.registration.closed) {
        return 'registration-closed';
    }
    return 'changed';
}
