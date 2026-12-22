import type { RallarConnectionOperations } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import type { GroupRef, GroupRole, GroupSnapshot } from '@shared/api/group-types.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import type { RallarGameParticipant } from '@shared/rallar-game/rematch.ts';

/** The page's reader of the server time a lease is judged by; the `rallar` facade is one. */
export type RallarGameServerClock = Pick<RallarConnectionOperations, 'deadlineAfter'>;

export interface RallarGameParticipationTarget {
    readonly roomRef?: GroupRef;
    readonly roomId?: string;
}

/**
 * A session's part in a room. `unknown` says that the page holds no server time to judge the lease by: a caller keeps
 * what it has and decides nothing, where `absent` says that the session holds no valid lease.
 */
export type RallarGameSessionParticipation =
    | { readonly status: 'unknown'; }
    | { readonly status: 'absent'; }
    | { readonly status: 'present'; readonly role: GroupRole; readonly generationId: string; };

/** Judges a session's presence lease by the latest possible server time, never by the device's clock. */
export function readRallarGameSessionParticipation(
    snapshot: GroupSnapshot | undefined,
    sessionId: string | undefined,
    clock: RallarGameServerClock
): RallarGameSessionParticipation {
    const serverEpochMs = clock.deadlineAfter(0);
    if (serverEpochMs === undefined) {
        return { status: 'unknown' };
    }
    const role = readActiveGroupSessionRole(snapshot, sessionId, serverEpochMs);
    const session = snapshot?.activeSessions.find((entry) => entry.sessionId === sessionId);
    return role === undefined || !session
        ? { status: 'absent' }
        : { status: 'present', role, generationId: session.generationId };
}

/** Reads a session's part in the room the target names, from the browser's room projection. */
export function readRallarGameTargetParticipation(
    rallar: RallarGameServerClock & { readonly rooms: { state(): RallarRoomState; }; },
    sessionId: string | undefined,
    target: RallarGameParticipationTarget
): RallarGameSessionParticipation {
    return readRallarGameSessionParticipation(readTargetSnapshot(rallar.rooms.state(), target), sessionId, rallar);
}

export function isRallarGamePlayer(participation: RallarGameSessionParticipation): boolean {
    return participation.status === 'present' && participation.role !== 'spectator';
}

/** The room's players with a valid lease, or undefined while the page holds no server time to judge one by. */
export function readRallarGameRoomParticipants(
    snapshot: GroupSnapshot | undefined,
    clock: RallarGameServerClock
): readonly RallarGameParticipant[] | undefined {
    const serverEpochMs = clock.deadlineAfter(0);
    return serverEpochMs === undefined ? undefined : readRallarGameParticipants(snapshot, serverEpochMs);
}

function readTargetSnapshot(state: RallarRoomState, target: RallarGameParticipationTarget): GroupSnapshot | undefined {
    const roomRef = target.roomRef ??
        (target.roomId === undefined || target.roomId === state.currentRoomId ? state.currentRoomRef : undefined);
    return roomRef && state.currentRoomRef && isSameGroupRef(roomRef, state.currentRoomRef)
        ? state.currentRoom
        : roomRef
        ? state.rooms.find((room) => isSameGroupRef(room.roomRef, roomRef))?.snapshot
        : undefined;
}
