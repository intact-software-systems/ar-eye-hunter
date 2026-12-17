import { toSafeApiTimingRecord } from '../to-safe-api-timing-record.ts';

export function successfulEnqueueTime(line: string): number | undefined {
    if (!line.includes('rtc-signaling-queue')) {
        return;
    }
    const row = toSafeApiTimingRecord(line);
    if (row?.component === 'rtc-signaling-queue' && row.operation === 'queued' && row.status === 'ok') {
        return row.atEpochMs;
    }
}
