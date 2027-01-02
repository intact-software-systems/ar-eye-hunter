import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { toRoomMoveList, type RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { ROOM_MOVE_LIST_LIMITS, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { toRoomShare, type RoomShare, type RoomSharesRecord } from '@shared/api/room-move-lists/room-shares.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { RuntimeStateReadBatchKeySelector } from '../../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { readLiveRoomRows, type LiveRoomRow, type RoomRowReader } from '../room-players/read-live-room-rows.ts';
import {
    canonicalStoredRoomMove,
    canonicalStoredRoomMoveList,
    canonicalStoredRoomShares,
    ROOM_MOVE_LISTS_NAMESPACE,
    ROOM_MOVES_NAMESPACE,
    ROOM_SHARES_NAMESPACE,
    roomMoveStorageKey,
    roomSharesStorageKey
} from './room-move-list-storage.ts';

export namespace RoomMoveListRepository {
    export interface ListWithShares {
        readonly list: RuntimeStateEntryValue<RoomMoveListRecord> | null;
        readonly shares: RuntimeStateEntryValue<RoomSharesRecord> | null;
    }

    export type ShareRefusal = Extract<RoomMoveListChange.Refusal, 'not-seated' | 'deal-unavailable'>;
}

export class RoomMoveListRepository {
    private readonly runtime: RoomRowReader;

    constructor(runtime: RoomRowReader) {
        this.runtime = runtime;
    }

    async findList(roomRef: GroupRef): Promise<RuntimeStateEntryValue<RoomMoveListRecord> | null> {
        const [stored] = await readLiveRoomRows(this.runtime, [toListSelector(roomRef)]);
        return stored ? canonicalStoredRoomMoveList(stored, roomRef) : null;
    }

    /** The list and the shares of one of its deals come from one statement, so they belong together. */
    async findListWithShares(roomRef: GroupRef, deal: number): Promise<RoomMoveListRepository.ListWithShares> {
        const stored = await readLiveRoomRows(this.runtime, [toListSelector(roomRef), {
            selectorId: 'shares',
            kind: 'key',
            namespace: ROOM_SHARES_NAMESPACE,
            key: roomSharesStorageKey(roomRef, deal)
        }]);
        const list = stored.find(({ namespace }) => namespace === ROOM_MOVE_LISTS_NAMESPACE);
        const shares = stored.find(({ namespace }) => namespace === ROOM_SHARES_NAMESPACE);
        return {
            list: list ? canonicalStoredRoomMoveList(list, roomRef) : null,
            shares: shares ? canonicalStoredRoomShares(shares, roomRef) : null
        };
    }

    /** What the seat of this player holds of a deal. It answers nobody else's share. */
    async readOwnShare(
        roomRef: GroupRef,
        deal: number,
        principalId: string
    ): Promise<Either<RoomMoveListRepository.ShareRefusal, RoomShare>> {
        const { list, shares } = await this.findListWithShares(roomRef, deal);
        const seated = list?.value.seats.find((seat) => seat.principalId === principalId);
        if (seated === undefined) {
            return Either.ofLeft('not-seated');
        }
        return shares === null
            ? Either.ofLeft('deal-unavailable')
            : Either.ofRight(toRoomShare(shares.value, seated.seat));
    }

    /** Every row of the room's moves and shares, for the one write that replaces the list they belong to. */
    async readReplacedRows(roomRef: GroupRef): Promise<readonly LiveRoomRow[]> {
        return await readLiveRoomRows(
            this.runtime,
            [ROOM_MOVES_NAMESPACE, ROOM_SHARES_NAMESPACE].map((namespace) => ({
                selectorId: namespace,
                kind: 'prefix',
                namespace,
                keyPrefix: `${groupStateGroupStorageKey(roomRef)}:`
            }))
        );
    }

    /** The list and its moves come from one statement, so a page never mixes a list with moves of its successor. */
    async readPage(roomRef: GroupRef, fromNumber: number): Promise<RoomMoveList.Read> {
        const numbers = Array.from({ length: ROOM_MOVE_LIST_LIMITS.readMoves }, (_, index) => fromNumber + index)
            .filter((number) => number <= ROOM_MOVE_LIST_LIMITS.moves);
        const stored = await readLiveRoomRows(this.runtime, [
            toListSelector(roomRef),
            ...numbers.map((number): RuntimeStateReadBatchKeySelector => ({
                selectorId: `move:${number}`,
                kind: 'key',
                namespace: ROOM_MOVES_NAMESPACE,
                key: roomMoveStorageKey(roomRef, number)
            }))
        ]);
        const list = stored.find(({ namespace }) => namespace === ROOM_MOVE_LISTS_NAMESPACE);
        return {
            list: list ? toRoomMoveList(canonicalStoredRoomMoveList(list, roomRef).value) : null,
            moves: stored.filter((row) => row !== list).map((row) => canonicalStoredRoomMove(row, roomRef).value.move)
        };
    }
}

function toListSelector(roomRef: GroupRef): RuntimeStateReadBatchKeySelector {
    return {
        selectorId: 'list',
        kind: 'key',
        namespace: ROOM_MOVE_LISTS_NAMESPACE,
        key: groupStateGroupStorageKey(roomRef)
    };
}
