import { rallar } from '@shared-web/browser/rallar.ts';
import {
    isRallarGamePlayer,
    readRallarGameSessionParticipation
} from '@shared-web/game/match/rallar-game-participation.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

export function isArenaSpectator(snapshot: GroupSnapshot | undefined, principalId: string | undefined): boolean {
    return snapshot?.members.some((member) =>
        member.principalId === principalId && member.status === 'active' && member.role === 'spectator'
    ) ?? false;
}

export function isCurrentArenaSpectator(): boolean {
    const session = rallar.session();
    return Boolean(session && isArenaSpectator(rallar.rooms.state().currentRoom, session.clientId));
}

/** Whether the session is proven to be one of the room's players, by server time. */
export function isArenaPlayerSession(snapshot: GroupSnapshot | undefined, sessionId: string): boolean {
    return isRallarGamePlayer(readRallarGameSessionParticipation(snapshot, sessionId, rallar));
}

export function isCurrentArenaPlayerSession(sessionId: string): boolean {
    return isArenaPlayerSession(rallar.rooms.state().currentRoom, sessionId);
}

/**
 * Whether the page keeps showing the session as one of the room's players: a proven player, and any session while the
 * page holds no server time to judge a lease by.
 */
export function keepsArenaPlayerSession(snapshot: GroupSnapshot | undefined, sessionId: string): boolean {
    const participation = readRallarGameSessionParticipation(snapshot, sessionId, rallar);
    return participation.status === 'unknown' || isRallarGamePlayer(participation);
}
