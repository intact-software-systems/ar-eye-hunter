import type { RoomMatchReport } from '@shared/api/room-move-lists/room-match-report.ts';

/** The finished match of a court. */
export interface CourtResult {
    /** Of the final record that the standings come from. */
    readonly digest: string;
    /** In the order of the ranks. */
    readonly standings: readonly RoomMatchReport.Standing[];
}
