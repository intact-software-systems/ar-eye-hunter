import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { isSameGroupRef, isSameGroupScope } from '../../../packages/shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '../../../packages/shared/api/group-types.ts';
import { validateRallarRouteId } from '../../../packages/shared/api/rallar-validation.ts';
import { roomGuestAccessMode } from '../../../packages/shared/api/room-guests/access.ts';

import type { NightGame } from '../src/game-night/round.ts';
import { isEventGame } from '../src/game-night/table-layout.ts';
import { scope } from '../src/table-participants.ts';
import {
    readActivePlayer,
    readCredentials,
    verification,
    workspace
} from './verify-player.ts';
import type { DestinationAccess } from './verify-round.ts';

interface DestinationTicket {
    readonly game: NightGame;
    readonly groupId: string;
    readonly matchId: string;
    readonly principalId: string;
    readonly sessionId: string;
    readonly reconnect: boolean;
}

const gameNight = { applicationId: 'rallar-game-night', workspaceId: 'default' };

export async function verifyDestination(
    target: string,
    ticket: ApiJsonValue,
    now: () => number
): Promise<DestinationAccess | 4001 | 1013> {
    const credentials = readCredentials(ticket);
    if (!credentials || !isApiJsonObject(ticket) || ticket.kind !== 'destination') {
        return 4001;
    }
    const { game, groupId, matchId, reconnect } = ticket;
    // Select the authenticated guest read even on servers allowing public account reads. The room API
    // verifies this bearer against the court lease, whose session must match the live player below.
    if (
        !isEventGame(game) || game === 'checkers' || 'watch' in ticket ||
        typeof ticket.authorization !== 'string' || !ticket.authorization.startsWith('Bearer guest.v1.') ||
        typeof matchId !== 'string' || typeof groupId !== 'string' ||
        groupId !== 'match-' + matchId ||
        !validateRallarRouteId(groupId).ok ||
        reconnect !== undefined && typeof reconnect !== 'boolean'
    ) {
        return 4001;
    }
    const path = target + '/api/state' + workspace + '/groups/' + encodeURIComponent(groupId);
    try {
        const snapshot = await verification.run(() => readActivePlayer(path, groupId, credentials));
        if (!snapshot) {
            return 4001;
        }
        const { principalId, sessionId } = credentials;
        return resolveDestinationAccess(snapshot, {
            game,
            groupId,
            matchId,
            principalId,
            sessionId,
            reconnect: reconnect === true
        }, now());
    }
    catch {
        return 1013;
    }
}

function resolveDestinationAccess(
    { group, members, activeSessions }: GroupSnapshot,
    { game, groupId, matchId, principalId, sessionId, reconnect }: DestinationTicket,
    now: number
): DestinationAccess | 4001 {
    const destination = group.eventRoom?.destination;
    const member = members.find((candidate) => candidate.principalId === principalId);
    const session = activeSessions.find((candidate) => candidate.sessionId === sessionId);
    if (
        !destination || destination.activity !== game || destination.matchId !== matchId ||
        !isSameGroupScope(destination.lobby, gameNight) ||
        !isSameGroupRef(destination.room, { ...scope, groupId }) ||
        group.maxMembers !== 2 || group.expiresAtEpochMs === null || !session ||
        member?.role !== 'member' || member.guestLease?.courtSessionId !== sessionId ||
        roomGuestAccessMode(group, member, now) !== 'room'
    ) {
        return 4001;
    }
    return {
        kind: 'destination',
        game,
        groupId,
        principalId,
        capacity: group.maxMembers,
        lobbyId: destination.lobby.groupId,
        courtId: destination.courtId,
        occurrence: destination.occurrence,
        closesAt: group.expiresAtEpochMs,
        seatClaim: sessionId,
        reconnect,
        validUntil: Math.min(member.guestLease.expiresAtEpochMs, session.expiresAtEpochMs)
    };
}
