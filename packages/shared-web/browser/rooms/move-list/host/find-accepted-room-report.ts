import { computeRoomMoveListResult } from '@shared/api/room-move-lists/compute-room-move-list-result.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { resolveRoomMoveListSeat } from '@shared/api/room-move-lists/room-move-list.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { RoomMoveListLog } from './room-move-list-log.ts';

/** The host's answer to this player's report, read from the log: the result as it was right after the report. */
export function findAcceptedRoomReport(
    log: RoomMoveListLog | null,
    principalId: string,
    { listId, lastNumber, value }: RoomMoveListChange.Report
): RoomMoveListChange.Reported | undefined {
    if (log?.list.listId !== listId) {
        return undefined;
    }
    const { seats } = log.list;
    const seat = resolveRoomMoveListSeat(log.list, principalId);
    const findMove = (number: number): number =>
        log.entries.findIndex(({ change }) => change.kind === 'move' && change.move.number === number);
    const start = lastNumber === 0 ? 0 : findMove(lastNumber);
    const end = findMove(lastNumber + 1);
    const reports = (start < 0 ? [] : log.entries.slice(start, end < 0 ? undefined : end))
        .flatMap(({ change }) => change.kind === 'report' ? [change.report] : []);
    const own = reports.findIndex((report) => report.seat === seat && jsonEquals(report.value, value));
    const result = computeRoomMoveListResult({ seats, lastNumber, reports: reports.slice(0, own + 1) });
    return result === null ? undefined : { status: 'reported', result };
}
