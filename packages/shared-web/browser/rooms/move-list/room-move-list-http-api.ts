import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeRoomMoveListChange,
    decodeRoomMoveListOutcome,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import { decodeRoomMoveListRead, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { decodeRoomShare, type RoomShare } from '@shared/api/room-move-lists/room-shares.ts';

import { readApiBaseUrl } from '../../api-client-config.ts';
import { readApiView } from '../../api/read-api-view.ts';
import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import { toStateGroupHttpPath } from '../../api/state-http-path.ts';

interface RoomMoveListReadRequest {
    readonly room: GroupRef;
    readonly session: AuthSession;
    readonly signal: AbortSignal | undefined;
}

export interface RoomMoveListPageRequest extends RoomMoveListReadRequest {
    readonly fromNumber: number;
}

export async function readRoomMoveListPage(
    { fromNumber, ...request }: RoomMoveListPageRequest
): Promise<RoomMoveList.Read> {
    const page = decodeRoomMoveListRead(await readMoveListView(request, `?from=${fromNumber}`));
    if (page.moves.length > 0 && page.moves[0].number !== fromNumber) {
        throw new Error('Room moves start at another number than the one asked for.');
    }
    return page;
}

export interface RoomShareRequest extends RoomMoveListReadRequest {
    readonly deal: number;
}

/** What the seat of this session holds of a deal. */
export async function readOwnRoomShare({ deal, ...request }: RoomShareRequest): Promise<RoomShare> {
    const share = decodeRoomShare(await readMoveListView(request, `/shares/${deal}`));
    if (share.deal !== deal) {
        throw new Error('The room share belongs to another deal than the one asked for.');
    }
    return share;
}

function readMoveListView(
    { room, session, signal }: RoomMoveListReadRequest,
    subpath: string
): ReturnType<typeof readApiView> {
    return readApiView({
        baseUrl: readApiBaseUrl(),
        path: `${toMoveListPath(room)}${subpath}`,
        session,
        signal: signal ?? new AbortController().signal,
        timeoutMs: 10_000
    });
}

export interface RoomMoveListChangeRequest {
    readonly room: GroupRef;
    readonly change: RoomMoveListChange;
    readonly requestId: string;
    readonly session: AuthSession;
    readonly signal: AbortSignal | undefined;
}

export async function changeRoomMoveList(
    { room, change, requestId, session, signal }: RoomMoveListChangeRequest
): Promise<RoomMoveListChange.Outcome> {
    const body = decodeRoomMoveListChange(structuredClone(change));
    return decodeRoomMoveListOutcome(
        await sendApiHttpRequest<RoomMoveListChange, ApiJsonValue>({
            baseUrl: readApiBaseUrl(),
            path: toApiMutationRequestPath(toMoveListPath(room), requestId),
            method: 'POST',
            body,
            options: { authSession: session, signal }
        })
    );
}

export function toMoveListPath(room: GroupRef): string {
    return `${toStateGroupHttpPath(room, room.groupId)}/move-list`;
}
