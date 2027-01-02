import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { isSameGroupRef } from '../../../packages/shared/api/api-type-utils.ts';
import { validateRallarRouteId } from '../../../packages/shared/api/rallar-validation.ts';
import { decodeRoomEventView } from '../../../packages/shared/api/room-events/decode-room-event-view.ts';
import type { RoomEvent } from '../../../packages/shared/api/room-events/room-event.ts';

import { isEventGame, type NightGame } from '../public-description.ts';
import { readNightTitle, readRotation } from '../src/game-night/round.ts';
import {
    matchedNight,
    readLayout,
    supportsCourtActivities
} from '../src/game-night/table-layout.ts';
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
    readonly closesAt: number;
}

interface StandingsAccess extends EventAccess {
    readonly kind: 'standings';
}

export interface LobbyAccess extends EventAccess {
    readonly kind: 'lobby';
    readonly game: NightGame;
    readonly timed: boolean;
    readonly rotation: readonly NightGame[];
    readonly courts: RoomEvent.View['courts'];
}

interface CourtAccess extends EventAccess {
    readonly game: NightGame;
    readonly principalId: string;
    readonly groupId: string;
    readonly occurrence: number;
    readonly capacity: number;
}

interface LocalCourtAccess extends CourtAccess {
    readonly kind: 'court';
    readonly seatClaim: number | null;
}

export type RoundAccess = LocalCourtAccess | DestinationAccess;

export interface DestinationAccess extends CourtAccess {
    readonly kind: 'destination';
    readonly courtId: string;
    readonly seatClaim: string;
    readonly validUntil: number;
    readonly reconnect: boolean;
}

interface TableEvent extends RoomEvent.View {
    readonly matchedActivity?: typeof matchedNight.games[number];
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

function toEventRequest(target: string, ticket: ApiJsonValue): EventRequest | undefined {
    const credentials = readCredentials(ticket);
    if (!credentials || !isApiJsonObject(ticket)) {
        return;
    }
    const { lobbyId } = ticket;
    if (typeof lobbyId === 'string' && validateRallarRouteId(lobbyId).ok) {
        return { groups: target + '/api/state' + workspace + '/groups/', lobbyId, credentials };
    }
}

export async function readTableEvent(target: string, ticket: ApiJsonValue) {
    const request = toEventRequest(target, ticket);
    if (!request) {
        return;
    }
    const event = await verification.run(() => readEvent(request));
    return typeof event === 'number' ? undefined : event;
}

export async function verifyRound(
    target: string,
    ticket: ApiJsonValue
): Promise<LobbyAccess | LocalCourtAccess | StandingsAccess | 1013 | 4001 | 4004> {
    const request = toEventRequest(target, ticket);
    if (!request || !isApiJsonObject(ticket)) {
        return 4001;
    }
    const { groupId, occurrence, watch, game } = ticket;
    try {
        const { kind } = ticket;
        if (kind === 'lobby' || kind === 'standings') {
            return await verification.run(() => readRoundAccess(request, kind));
        }
        if (
            !isEventGame(game) || typeof groupId !== 'string' || !validateRallarRouteId(groupId).ok ||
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

function isTableEvent(event: RoomEvent.View): event is TableEvent {
    return event.matchedActivity === undefined || isEventGame(event.matchedActivity);
}

async function readEvent({ groups, lobbyId, credentials }: EventRequest): Promise<TableEvent | 4001 | 4004> {
    const path = groups + encodeURIComponent(lobbyId);
    const response = await readState(path + '/event', credentials.request);
    if (response.status !== 200) {
        await response.body?.cancel();
        return 4001;
    }
    const event = decodeRoomEventView(await response.json());
    const { principalId } = credentials;
    if (
        event.principalId !== principalId || !isSameGroupRef(event.lobby, { ...scope, groupId: lobbyId }) ||
        !isTableEvent(event) || !supportsCourtActivities(event.courts)
    ) {
        return 4001;
    }
    return event.closed ? 4004 : event;
}

async function readRoundAccess(
    request: EventRequest,
    requested: CourtRequest | 'lobby' | 'standings'
): Promise<LobbyAccess | LocalCourtAccess | StandingsAccess | 4001 | 4004> {
    const event = await readEvent(request);
    if (typeof event === 'number') {
        return event;
    }
    const { groups, lobbyId, credentials } = request;
    const path = groups + encodeURIComponent(lobbyId);
    if (requested === 'standings') {
        if (!await hasActiveEventSession(event, request)) {
            return 4001;
        }
        return { kind: requested, lobbyId, closesAt: event.closesAt };
    }
    if (requested === 'lobby') {
        const snapshot = await readActivePlayer(path, lobbyId, credentials);
        if (!snapshot) {
            return 4001;
        }
        const activity = event.courts[0]?.activity;
        const settings = isEventGame(activity) ? { game: activity, timed: false } : event.matchedActivity === undefined
            ? readNightTitle(snapshot.group.displayName)
            : { game: event.matchedActivity, timed: matchedNight.timed };
        if (!settings) {
            return 4001;
        }
        const { game, timed } = settings;
        const rotation = readRotation(event.courts, snapshot.group.displayName);
        return { kind: requested, lobbyId, game, timed, rotation, closesAt: event.closesAt, courts: event.courts };
    }
    return readCourtAccess(event, request, requested);
}

async function hasActiveEventSession(event: RoomEvent.View, { groups, lobbyId, credentials }: EventRequest) {
    // Entering a court replaces the lobby session. Only the private event view identifies a claimed court.
    const { offer } = event;
    if (
        offer?.deadline === null &&
        await readActivePlayer(groups + encodeURIComponent(offer.groupId), offer.groupId, credentials)
    ) {
        return true;
    }
    return !!await readActivePlayer(groups + encodeURIComponent(lobbyId), lobbyId, credentials);
}

async function readCourtAccess(
    event: TableEvent,
    request: EventRequest,
    { groupId, occurrence, watch, game }: CourtRequest
): Promise<LocalCourtAccess | 4001 | 4004> {
    const { groups, lobbyId, credentials } = request;
    if (event.matchedActivity !== undefined && game !== event.matchedActivity) {
        return 4001;
    }
    const court = event.courts.find((candidate) => candidate.groupId === groupId);
    if (court?.occurrence !== occurrence || !readLayout(event.courts.map((candidate) => candidate.capacity))) {
        return 4004;
    }
    if (court.activity === 'hearts' || court.capacity > 2 || court.activity && game !== court.activity) {
        return 4001;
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
        return await hasActiveEventSession(event, request) ? { ...access, seatClaim: null } : 4001;
    }
    const { offer } = event;
    if (
        offer?.deadline !== null || offer.groupId !== groupId || offer.occurrence !== occurrence ||
        !await readActivePlayer(groups + encodeURIComponent(groupId), groupId, credentials)
    ) {
        return 4001;
    }
    return { ...access, seatClaim: offer.offerRevision };
}
