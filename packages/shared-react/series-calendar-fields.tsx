import type { WeeklySeriesSchedule } from '@shared/api/group-sessions/weekly-series-schedule.ts';

export function weeklyFields(form: FormData): WeeklySeriesSchedule {
    const firstDate = String(form.get('firstDate'));
    return { firstDate, endDate: String(form.get('endDate') ?? firstDate),
        localTime: String(form.get('localTime')), timeZone: String(form.get('timeZone')) };
}

export function CalendarFields({ schedule, singleDate = false }: { readonly schedule?: WeeklySeriesSchedule; readonly singleDate?: boolean }) {
    return <>
        <label>{singleDate ? 'Date' : 'First date'}<input required name="firstDate" type="date" defaultValue={schedule?.firstDate} /></label>
        {!singleDate && <label>End date<input required name="endDate" type="date" defaultValue={schedule?.endDate} /></label>}
        <label>{singleDate ? 'Local time' : 'Weekly local time'}<input required name="localTime" type="time" defaultValue={schedule?.localTime} /></label>
        <label>Time zone<input required name="timeZone" defaultValue={schedule?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} /></label>
    </>;
}
