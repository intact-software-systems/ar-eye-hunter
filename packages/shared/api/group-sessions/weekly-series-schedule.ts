/** Calendar dates are inclusive and use the organizer's named time zone. */
export interface WeeklySeriesSchedule {
    readonly firstDate: string;
    readonly endDate: string;
    readonly localTime: string;
    readonly timeZone: string;
}
