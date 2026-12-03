import { Temporal } from '@js-temporal/polyfill';
import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { WeeklySeriesSchedule } from '@shared/api/group-sessions/weekly-series-schedule.ts';

export interface WeeklyOccurrenceTime {
    readonly localDate: string;
    readonly startsAtEpochMs: number;
}

export function expandWeeklySeries(schedule: WeeklySeriesSchedule): readonly WeeklyOccurrenceTime[] {
    requireExactKeys(requireRecord(schedule, 'Weekly schedule'), ['firstDate', 'endDate', 'localTime', 'timeZone'], 'Weekly schedule');
    const first = readDate(schedule.firstDate);
    const end = readDate(schedule.endDate);
    if (Temporal.PlainDate.compare(end, first) < 0 || first.until(end).days >= 7 * 104) {
        throw new RangeError('Weekly series must contain between one and 104 dates.');
    }
    requireString(schedule.timeZone, 'Series time zone');
    if (/^[+-]/.test(schedule.timeZone)) throw new RangeError('A weekly series requires a named time zone.');
    if (typeof schedule.localTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.localTime)) {
        throw new RangeError('Series time must use HH:mm.');
    }
    const time = Temporal.PlainTime.from(schedule.localTime);
    const occurrences: WeeklyOccurrenceTime[] = [];
    for (let date = first; Temporal.PlainDate.compare(date, end) <= 0; date = date.add({ weeks: 1 })) {
        // Advance through a spring gap and select the first instant of a repeated autumn time.
        const start = date.toPlainDateTime(time).toZonedDateTime(schedule.timeZone, { disambiguation: 'compatible' });
        occurrences.push({ localDate: date.toString(), startsAtEpochMs: start.epochMilliseconds });
    }
    return occurrences;
}

function readDate(value: string): Temporal.PlainDate {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RangeError('Series dates must use YYYY-MM-DD.');
    return Temporal.PlainDate.from(value);
}
