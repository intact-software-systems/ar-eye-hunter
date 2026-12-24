import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { isSameGroupRef } from '../../../packages/shared/api/api-type-utils.ts';
import { validateRallarRouteId } from '../../../packages/shared/api/rallar-validation.ts';
import { decodeRoomEventView } from '../../../packages/shared/api/room-events/decode-room-event-view.ts';
import type { RoomEvent } from '../../../packages/shared/api/room-events/room-event.ts';

import {
    isNightGame,
    readNightTitle,
    type NightGame
} from '../src/game-night/round.ts';
import { readLayout } from '../src/game-night/table-layout.ts';
import { scope } from '../src/table-participants.ts';
import {
    readActivePlayer,
    readCredentials,
    readState,
    verification,
    workspace,
    type TableCredentials
} from './verify-player.ts';

interface EventAccess {
    readonly lobbyId: string;
    readonly game: NightGame;
    readonly closesAt: number;
}
export interface LobbyAccess extends EventAccess {
    readonly kind: 'lobby' | 'standings';
    readonly courts: RoomEvent.View['courts'];
}
export interface RoundAccess extends EventAccess {
    readonly kind: 'court';
    readonly principalId: string;
    readonly groupId: string;
    readonly occurrence: number;
    readonly capacity: number;
    readonly offerRevision: number | null;
}

interface EventRequest {
    readonly groups: string;
    readonly credentials: TableCredentials;
    readonly lobbyId: string;
}
interface CourtRequest {
    readonly game: NightGame;
    readonly groupId: string;
    readonly occurrence: number;
    readonly watch: boolean;
}

export async function verifyRound(
    target: string,
    ticket: ApiJsonValue
): Promise<LobbyAccess | RoundAccess | 1013 | 4001 | 4004> {
    const credentials = readCredentials(ticket);
    if (!credentials || !isApiJsonObject(ticket)) {
        return 4001;
    }
    const { lobbyId, groupId, occurrence, watch, game } = ticket;
    if (typeof lobbyId !== 'string' || !validateRallarRouteId(lobbyId).ok) {
        return 4001;
    }

    const groups = target + '/api/state' + workspace + '/groups/';
    const request = { groups, lobbyId, credentials };
    try {
        const { kind } = ticket;
        if (kind === 'lobby' || kind === 'standings') {
            return await verification.run(() => readRoundAccess(request, kind));
        }
        if (
            !isNightGame(game) || typeof groupId !== 'string' || !validateRallarRouteId(groupId).ok ||
            typeof occurrence !== 'number' || !Number.isSafeInteger(occurrence) || occurrence < 1 ||
            typeof watch !== 'boolean'
        ) {
            return 4001;
        }
        return await verification.run(() => readRoundAccess(request, { groupId, occurrence, watch, game }));
    }
    catch {
        return 1013;
    }
}

async function readRoundAccess(
    request: EventRequest,
    requested: CourtRequest | LobbyAccess['kind']
): Promise<LobbyAccess | RoundAccess | 4001 | 4004> {
    const { groups, lobbyId, credentials } = request;
    const path = groups + encodeURIComponent(lobbyId);
    const response = await readState(path + '/event', credentials.request);
    if (response.status !== 200) {
        await response.body?.cancel();
        return 4001;
    }
    const event = decodeRoomEventView(await response.json());
    const { principalId } = credentials;
    if (event.principalId !== principalId || !isSameGroupRef(event.lobby, { ...scope, groupId: lobbyId })) {
        return 4001;
    }
    if (event.closed) {
        return 4004;
    }
    if (typeof requested === 'string') {
        const snapshot = await readActivePlayer(path, lobbyId, credentials);
        const title = snapshot && readNightTitle(snapshot.group.displayName);
        if (!title) {
            return 4001;
        }
        return { kind: requested, lobbyId, game: title.game, closesAt: event.closesAt, courts: event.courts };
    }
    return readCourtAccess(event, request, requested);
}

async function readCourtAccess(
    event: RoomEvent.View,
    { groups, lobbyId, credentials }: EventRequest,
    { groupId, occurrence, watch, game }: CourtRequest
): Promise<RoundAccess | 4001 | 4004> {
    const court = event.courts.find((candidate) => candidate.groupId === groupId);
    if (court?.occurrence !== occurrence || !readLayout(event.courts.map((candidate) => candidate.capacity))) {
        return 4004;
    }
    const access = {
        kind: 'court' as const,
        game,
        lobbyId,
        groupId,
        occurrence,
        capacity: court.capacity,
        principalId: credentials.principalId,
        closesAt: event.closesAt
    };
    if (watch) {
        return { ...access, offerRevision: null };
    }
    const { offer } = event;
    if (
        offer?.deadline !== null || offer.groupId !== groupId || offer.occurrence !== occurrence ||
        !await readActivePlayer(groups + encodeURIComponent(groupId), groupId, credentials)
    ) {
        return 4001;
    }
    return { ...access, offerRevision: offer.offerRevision };
}
