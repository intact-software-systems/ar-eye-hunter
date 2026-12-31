import type { GroupRef } from '@shared/api/group-types.ts';
import { toRoomMoveList, type RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { ROOM_MOVE_LIST_LIMITS, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import type {
    RuntimeStateReadBatchKeySelector,
    RuntimeStateReadBatchSelector
} from '../../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { toGroupStateReadBatchLiveSelections } from '../group-state/persistence/group-state-persistence-contracts.ts';
import type { JsonWireValue } from '../protocol/json-wire-identity.ts';
import {
    canonicalStoredRoomMove,
    canonicalStoredRoomMoveList,
    ROOM_MOVE_LISTS_NAMESPACE,
    ROOM_MOVES_NAMESPACE,
    roomMoveStorageKey
} from './room-move-list-storage.ts';

export class RoomMoveListRepository {
    private readonly runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>;

    constructor(runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>) {
        this.runtime = runtime;
    }

    async findList(roomRef: GroupRef): Promise<RuntimeStateEntryValue<RoomMoveListRecord> | null> {
        const [stored] = await this.readEntries([toListSelector(roomRef)]);
        return stored ? canonicalStoredRoomMoveList(stored, roomRef) : null;
    }

    /** Every move row of the room, for the one write that replaces the list they belong to. */
    async readMoveEntries(roomRef: GroupRef): Promise<readonly RuntimeStateEntry[]> {
        const stored = await this.readEntries([{
            selectorId: 'moves',
            kind: 'prefix',
            namespace: ROOM_MOVES_NAMESPACE,
            keyPrefix: `${groupStateGroupStorageKey(roomRef)}:`
        }]);
        return stored.map(({ entry }) => entry);
    }

    /** The list and its moves come from one statement, so a page never mixes a list with moves of its successor. */
    async readPage(roomRef: GroupRef, fromNumber: number): Promise<RoomMoveList.Read> {
        const numbers = Array.from({ length: ROOM_MOVE_LIST_LIMITS.readMoves }, (_, index) => fromNumber + index)
            .filter((number) => number <= ROOM_MOVE_LIST_LIMITS.moves);
        const listKey = groupStateGroupStorageKey(roomRef);
        const stored = await this.readEntries([
            toListSelector(roomRef),
            ...numbers.map((number): RuntimeStateReadBatchKeySelector => ({
                selectorId: `move:${number}`,
                kind: 'key',
                namespace: ROOM_MOVES_NAMESPACE,
                key: roomMoveStorageKey(roomRef, number)
            }))
        ]);
        const list = stored.find(({ entry }) => entry.key === listKey);
        return {
            list: list ? toRoomMoveList(canonicalStoredRoomMoveList(list, roomRef).value) : null,
            moves: stored.filter((row) => row !== list).map((row) => canonicalStoredRoomMove(row, roomRef).value.move)
        };
    }

    private async readEntries(
        selectors: readonly RuntimeStateReadBatchSelector[]
    ): Promise<readonly RuntimeStateEntryValue<JsonWireValue>[]> {
        const selections = await this.runtime.readRuntimeStateBatch(selectors);
        return toGroupStateReadBatchLiveSelections(selectors, selections, Date.now())
            .flatMap(({ entries }) => entries);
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
