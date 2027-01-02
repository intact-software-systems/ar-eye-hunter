import type { CourtReceipt } from '@shared/api/room-events/court-receipt.ts';
import type { RoomMatchReport } from '@shared/api/room-move-lists/room-match-report.ts';

/** The finished match of a court, from the source that the court's deployment names. */
export interface CourtResult {
    readonly trust: CourtReceipt['trust'];
    /** Of the final record that the standings come from. */
    readonly digest: string;
    /** In the order of the ranks. */
    readonly standings: readonly RoomMatchReport.Standing[];
}
