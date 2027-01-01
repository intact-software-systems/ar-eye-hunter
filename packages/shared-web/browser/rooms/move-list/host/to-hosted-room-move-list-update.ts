import { toRoomMoveList } from '@shared/api/room-move-lists/room-move-list-record.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { RoomMoveListPlace } from '../room-move-list-place.ts';
import type { RoomMoveListLog } from './room-move-list-log.ts';

export interface HostedRoomMoveListView {
    readonly log: RoomMoveListLog | null;
    readonly lost: readonly RoomMoveListLog.Entry[];
    /** Whether a present host confirmed that `log` is the room's list. */
    readonly isCurrent: boolean;
    readonly hostReturnsByEpochMs: number | null;
    readonly error: string | null;
}

/** What one listener was told last. */
export interface HostedRoomMoveListDelivery {
    readonly update: RoomMoveListPlace.Update | null;
    /** The list whose moves were delivered, and the last number of them. */
    readonly listDigest: string | null;
    readonly lastNumber: number;
}

export const NO_HOSTED_ROOM_MOVE_LIST_DELIVERY: HostedRoomMoveListDelivery = {
    update: null,
    listDigest: null,
    lastNumber: 0
};

/** The next update for a listener; the same delivery when it would learn nothing. */
export function toHostedRoomMoveListDelivery(
    last: HostedRoomMoveListDelivery,
    view: HostedRoomMoveListView
): HostedRoomMoveListDelivery {
    const listDigest = view.log?.digests[0] ?? null;
    const delivered = listDigest === last.listDigest ? last.lastNumber : 0;
    const update = toUpdate(view, delivered);
    if (isRepeated(last.update, update)) {
        return last;
    }
    return update.status === 'current' || update.status === 'ended'
        ? { update, listDigest, lastNumber: view.log?.list.lastNumber ?? 0 }
        : { ...last, update };
}

export function toRoomMoves(entries: readonly RoomMoveListLog.Entry[]): readonly RoomMoveList.Move[] {
    return entries.flatMap(({ change }) => change.kind === 'move' ? [change.move] : []);
}

function toUpdate(view: HostedRoomMoveListView, delivered: number): RoomMoveListPlace.Update {
    const { log, lost, isCurrent, hostReturnsByEpochMs, error } = view;
    if (log !== null && lost.length > 0) {
        return { status: 'diverged', place: 'host', list: toRoomMoveList(log.list), lostMoves: toRoomMoves(lost) };
    }
    const moves = toRoomMoves(log?.entries ?? []).slice(delivered);
    if (log?.isOver) {
        return { status: 'ended', place: 'host', reason: 'host-left', list: toRoomMoveList(log.list), moves };
    }
    return isCurrent
        ? { status: 'current', place: 'host', list: log && toRoomMoveList(log.list), moves }
        : { status: 'stale', place: 'host', hostReturnsByEpochMs, error };
}

function isRepeated(last: RoomMoveListPlace.Update | null, next: RoomMoveListPlace.Update): boolean {
    return last !== null && jsonEquals(withoutMoves(last), withoutMoves(next)) &&
        !('moves' in next && next.moves.length > 0);
}

function withoutMoves(update: RoomMoveListPlace.Update): RoomMoveListPlace.Update {
    return 'moves' in update ? { ...update, moves: [] } : update;
}
