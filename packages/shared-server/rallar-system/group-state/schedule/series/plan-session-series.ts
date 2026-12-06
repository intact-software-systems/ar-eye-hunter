import { Temporal } from '@js-temporal/polyfill';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { SeriesCommand, SeriesEdit, SeriesOccurrence, SeriesPreview, SeriesView } from '@shared/api/group-sessions/group-session-series.ts';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import { expandWeeklySeries, type WeeklyOccurrenceTime } from './expand-weekly-series.ts';

function seasonDate(startsAtEpochMs: number, timeZone: string): string {
    return Temporal.Instant.fromEpochMilliseconds(startsAtEpochMs).toZonedDateTimeISO(timeZone).toPlainDate().toString();
}

function opensAt(startsAtEpochMs: number): number {
    return toGroupSessionTiming({ revision: 1, startsAtEpochMs, cancelledAtEpochMs: null }, startsAtEpochMs).lobbyOpensAtEpochMs;
}

interface OccurrenceInput {
    readonly series: GroupRef;
    readonly ordinal: number;
    readonly time: WeeklyOccurrenceTime;
    readonly now: number;
}

function occurrence({ series, ordinal, time, now }: OccurrenceInput): SeriesOccurrence {
    if (now >= opensAt(time.startsAtEpochMs)) throw new TypeError('The occurrence lobby must open in the future.');
    const roomRef = { ...series, groupId: 'date-' + computeSha256CanonicalJson({ series, ordinal }) };
    return { ordinal, roomRef, ...time, exception: false, cancelled: false };
}

export function publishWeeklySeries(ref: GroupRef, command: Extract<SeriesCommand, { action: 'publish' }>, now: number): SeriesView {
    return { seriesId: ref.groupId, revision: 1, ...(command.liveStandby && { liveStandby: true }), capacity: command.capacity, displayName: command.displayName,
        schedule: command.schedule, occurrences: expandWeeklySeries(command.schedule).map((time, index) => occurrence({ series: ref, ordinal: index + 1, time, now })) };
}

interface PlanSeriesEditInput {
    readonly series: SeriesView;
    readonly edit: SeriesEdit;
    readonly bookings: ReadonlyMap<number, number>;
    readonly now: number;
}

export interface SeriesEditPlan {
    readonly after: SeriesView;
    readonly changes: SeriesPreview['changes'];
}

export function planSeriesEdit({ series, edit, bookings, now }: PlanSeriesEditInput): SeriesEditPlan {
    const first = series.occurrences.find(date => date.ordinal === edit.ordinal);
    if (!first) throw new TypeError('Unknown series occurrence.');
    const times = edit.schedule && expandWeeklySeries(edit.schedule);
    if (edit.scope === 'date' && times && times.length !== 1) throw new TypeError('A single-date edit must choose one date.');
    const length = edit.scope === 'date' ? edit.ordinal : Math.max(series.occurrences.length, edit.ordinal - 1 + (times?.length ?? 0));
    if (length > 104) throw new TypeError('A weekly series can contain at most 104 dates.');
    const schedule = edit.scope === 'future' && edit.schedule ? edit.schedule : series.schedule;
    const shortenedEnd = schedule.endDate < series.schedule.endDate ? schedule.endDate : null;
    const changes: SeriesPreview['changes'][number][] = [];
    const dates = [...series.occurrences];
    for (let ordinal = edit.ordinal; ordinal <= length; ordinal++) {
        const old = dates[ordinal - 1];
        const outsideShortenedSeason = old?.exception && shortenedEnd !== null && seasonDate(old.startsAtEpochMs, schedule.timeZone) > shortenedEnd;
        const time = outsideShortenedSeason ? undefined : times?.[ordinal - edit.ordinal];
        let outcome: SeriesPreview['changes'][number]['outcome'];
        if (!old) {
            if (!time) throw new TypeError('Missing occurrence time.');
            dates.push(occurrence({ series: { ...first.roomRef, groupId: series.seriesId }, ordinal, time, now }));
            outcome = 'create';
        } else if (now >= opensAt(old.startsAtEpochMs)) outcome = 'protected';
        else if (edit.scope === 'future' && old.exception && (old.cancelled || (edit.schedule && !outsideShortenedSeason))) outcome = 'exception';
        else if (!time && old.cancelled || (time?.startsAtEpochMs === old.startsAtEpochMs && !old.cancelled)) outcome = 'unchanged';
        else {
            if (time && now >= opensAt(time.startsAtEpochMs)) throw new TypeError('The rescheduled lobby must open in the future.');
            outcome = time ? 'reschedule' : 'cancel';
            dates[ordinal - 1] = { ...old, ...time, cancelled: !time, exception: old.exception || edit.scope === 'date' };
        }
        const date = dates[ordinal - 1]!;
        changes.push({ ordinal, roomRef: date.roomRef, outcome, before: old && !old.cancelled ? old.startsAtEpochMs : null,
            after: date.cancelled ? null : date.startsAtEpochMs, bookings: bookings.get(ordinal) ?? 0 });
    }
    const activeDates = dates.filter(date => !date.cancelled).map(date => seasonDate(date.startsAtEpochMs, schedule.timeZone));
    if (new Set(activeDates).size !== activeDates.length) throw new TypeError('An edit would create overlapping occurrences.');
    const after = { ...series, revision: series.revision + 1, schedule, occurrences: dates };
    return { after, changes };
}
