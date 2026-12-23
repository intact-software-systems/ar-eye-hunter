import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { isSameGroupRef } from '../../../packages/shared/api/api-type-utils.ts';
import { validateRallarRouteId } from '../../../packages/shared/api/rallar-validation.ts';
import { decodeRoomEventView } from '../../../packages/shared/api/room-events/decode-room-event-view.ts';

import { scope } from '../src/table-participants.ts';
import {
    readActivePlayer,
    readCredentials,
    readState,
    verification,
    workspace,
    type TableCredentials
} from './verify-player.ts';

export interface RoundAccess {
    readonly principalId: string;
    readonly lobbyId: string;
    readonly groupId: string;
    readonly occurrence: number;
    readonly closesAt: number;
    readonly offerRevision: number | null;
}

interface RoundRequest {
    readonly groups: string;
    readonly lobbyId: string;
    readonly groupId: string;
    readonly occurrence: number;
    readonly watch: boolean;
    readonly credentials: TableCredentials;
}

export async function verifyRound(target: string, ticket: ApiJsonValue): Promise<RoundAccess | 1013 | 4001 | 4004> {
    const credentials = readCredentials(ticket);
    if (!credentials || !isApiJsonObject(ticket)) {
        return 4001;
    }
    const { lobbyId, groupId, occurrence, watch } = ticket;
    if (
        typeof lobbyId !== 'string' || !validateRallarRouteId(lobbyId).ok ||
        typeof groupId !== 'string' || !validateRallarRouteId(groupId).ok ||
        typeof occurrence !== 'number' || !Number.isSafeInteger(occurrence) || occurrence < 1 ||
        typeof watch !== 'boolean'
    ) {
        return 4001;
    }

    const groups = target + '/api/state' + workspace + '/groups/';
    try {
        return await verification.run(() =>
            readRoundAccess({ groups, lobbyId, groupId, occurrence, watch, credentials })
        );
    }
    catch {
        return 1013;
    }
}

async function readRoundAccess(
    { groups, lobbyId, groupId, occurrence, watch, credentials }: RoundRequest
): Promise<RoundAccess | 4001 | 4004> {
    const response = await readState(groups + encodeURIComponent(lobbyId) + '/event', credentials.request);
    if (response.status !== 200) {
        await response.body?.cancel();
        return 4001;
    }
    const event = decodeRoomEventView(await response.json());
    const { principalId } = credentials;
    if (event.principalId !== principalId || !isSameGroupRef(event.lobby, { ...scope, groupId: lobbyId })) {
        return 4001;
    }
    const court = event.courts.find((candidate) => candidate.groupId === groupId);
    if (
        event.closed || event.closesAt <= Date.now() || court?.occurrence !== occurrence || court.capacity !== 2
    ) {
        return 4004;
    }
    const access = { lobbyId, groupId, occurrence, principalId, closesAt: event.closesAt };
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
