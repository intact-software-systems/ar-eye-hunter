import type { RoomPlayerSession } from '@shared/api/group-presence/present-room-players.ts';
import { computeRoomMoveListChange } from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { computeRoomMoveListValueBytes } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { ROOM_MOVE_LIST_LIMITS } from '@shared/api/room-move-lists/room-move-list.ts';

import { toObservedRoomPresence } from '../../../state-read/to-observed-room-presence.ts';
import type { GroupSnapshot } from '../../room-group-state-translation.ts';
import type { RoomMoveListLog } from './room-move-list-log.ts';

export interface HostedRoomMoveListChangeInput {
    readonly log: RoomMoveListLog | null;
    readonly snapshot: GroupSnapshot | null;
    readonly nowEpochMs: number;
    readonly player: RoomPlayerSession;
    readonly requestId: string;
    readonly change: RoomMoveListChange;
}

export interface ComputedHostedRoomMoveListChange {
    readonly outcome: RoomMoveListChange.Outcome;
    /** What the host adds to its log; null when nothing changes. */
    readonly entry: RoomMoveListLog.Change | null;
}

/** The shared rule over the host's log. */
export function computeHostedRoomMoveListChange(
    input: HostedRoomMoveListChangeInput
): ComputedHostedRoomMoveListChange {
    const { log, snapshot, nowEpochMs, player, requestId, change } = input;
    if (change.action === 'report' && log && computeReportBytes(log) > ROOM_MOVE_LIST_LIMITS.listBytes) {
        return { outcome: { status: 'refused', code: 'list-too-large' }, entry: null };
    }
    if (change.action === 'append' && change.alertSeats) {
        return { outcome: { status: 'refused', code: 'alerts-need-server' }, entry: null };
    }
    const { outcome, write } = computeRoomMoveListChange(
        {
            snapshot: snapshot && toObservedRoomPresence(snapshot, nowEpochMs),
            nowEpochMs,
            list: log && log.list,
            hidden: null
        },
        player,
        change
    );
    if (write === null) {
        return { outcome, entry: null };
    }
    if (write.move !== null) {
        return { outcome, entry: { kind: 'move', requestId, move: write.move } };
    }
    const report = write.list.reports.at(-1);
    return {
        outcome,
        entry: report ? { kind: 'report', report } : { kind: 'opening', list: write.list }
    };
}

/** Reports stay in the log after a later move, so they need a bound of their own. */
function computeReportBytes({ entries }: RoomMoveListLog): number {
    return entries.reduce(
        (bytes, { change }) =>
            change.kind === 'report' ? bytes + computeRoomMoveListValueBytes(change.report.value) : bytes,
        0
    );
}
