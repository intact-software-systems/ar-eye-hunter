import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeNearbyRoomRequest,
    decodeNearbyRoomResult,
    decodeNearbyRooms,
    type NearbyRoomObservation,
    type NearbyRoomRequest,
    type NearbyRoomResult
} from '@shared/api/nearby/nearby-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import { toStateGroupHttpPath, toStateScopeHttpPath } from '../../api/state-http-path.ts';
import { readNearbyApiBaseUrl } from './nearby-api-address.ts';

export interface NearbyRoomChange {
    readonly roomRef: GroupRef;
    readonly session: AuthSession;
    readonly requestId: string;
    readonly request: NearbyRoomRequest;
    readonly signal: AbortSignal;
}

export async function changeNearbyRoom(change: NearbyRoomChange): Promise<NearbyRoomResult> {
    const path = toStateGroupHttpPath(change.roomRef, change.roomRef.groupId) + '/nearby';
    const response = await sendApiHttpRequest({
        baseUrl: readNearbyApiBaseUrl(),
        path: toApiMutationRequestPath(path, change.requestId),
        method: 'POST',
        body: decodeNearbyRoomRequest(change.request),
        options: { authSession: change.session, signal: change.signal }
    });
    return decodeNearbyRoomResult(response);
}

export async function readNearbyRooms(scope: StateScope, signal: AbortSignal): Promise<NearbyRoomObservation> {
    const response = await sendApiHttpRequest({
        baseUrl: readNearbyApiBaseUrl(),
        path: toStateScopeHttpPath(scope) + '/nearby',
        method: 'GET',
        body: undefined,
        options: { authSession: null, signal }
    });
    return decodeNearbyRooms(response);
}
