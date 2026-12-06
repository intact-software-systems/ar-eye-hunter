import { requireEpoch, requireExactKeys, requireRecord } from '../exact-object-decoding.ts';

export interface SessionAttendance {
    readonly checkedIn: number;
    readonly awaitingEntry: number;
    readonly offered: number;
    readonly waiting: number;
    readonly nextDeadlineEpochMs: number | null;
}

export function decodeSessionAttendance(value: unknown): SessionAttendance {
    const row = requireRecord(value, 'Host attendance');
    requireExactKeys(
        row,
        ['checkedIn', 'awaitingEntry', 'offered', 'waiting', 'nextDeadlineEpochMs'],
        'Host attendance'
    );
    for (const key of ['checkedIn', 'awaitingEntry', 'offered', 'waiting'] as const) {
        requireEpoch(row[key], 'Attendance count');
    }
    if (row.nextDeadlineEpochMs !== null) {
        requireEpoch(row.nextDeadlineEpochMs, 'Next attendance deadline');
    }
    return {
        checkedIn: Number(row.checkedIn),
        awaitingEntry: Number(row.awaitingEntry),
        offered: Number(row.offered),
        waiting: Number(row.waiting),
        nextDeadlineEpochMs: row.nextDeadlineEpochMs === null ? null : Number(row.nextDeadlineEpochMs)
    };
}
