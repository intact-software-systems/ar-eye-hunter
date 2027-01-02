import { jsonEquals } from '../../repository/state-utils.ts';
import type { RoomMoveList } from './room-move-list.ts';

export interface RoomMoveListReports {
    readonly seats: readonly RoomMoveList.Seat[];
    readonly lastNumber: number;
    readonly reports: readonly RoomMoveList.Report[];
}

/**
 * One pair of different reports is a dispute even while other seats are silent. More than half of the seats agree for
 * all when nobody reported anything else; with one or two seats that is every seat.
 */
export function computeRoomMoveListResult(
    { seats, lastNumber, reports }: RoomMoveListReports
): RoomMoveList.Result | null {
    if (reports.length === 0) {
        return null;
    }
    if (reports.some((report) => !jsonEquals(report.value, reports[0].value))) {
        return { status: 'disputed', trust: 'player-reported', lastNumber, reports };
    }
    return reports.length * 2 > seats.length
        ? { status: 'agreed', trust: 'player-agreed', lastNumber, reports }
        : { status: 'unconfirmed', trust: 'player-reported', lastNumber, reports };
}
