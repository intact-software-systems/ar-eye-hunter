import type { WeeklySeriesSchedule } from '@shared/api/group-sessions/weekly-series-schedule.ts';

export function weeklyFields(form: FormData): WeeklySeriesSchedule {
    return { firstDate: String(form.get('firstDate')), endDate: String(form.get('endDate')),
        localTime: String(form.get('localTime')), timeZone: String(form.get('timeZone')) };
}

export function CalendarFields({ schedule }: { readonly schedule?: WeeklySeriesSchedule }) {
    return <>
        <label>First date<input required name="firstDate" type="date" defaultValue={schedule?.firstDate} /></label>
        <label>End date<input required name="endDate" type="date" defaultValue={schedule?.endDate} /></label>
        <label>Weekly local time<input required name="localTime" type="time" defaultValue={schedule?.localTime} /></label>
        <label>Time zone<input required name="timeZone" defaultValue={schedule?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} /></label>
    </>;
}
