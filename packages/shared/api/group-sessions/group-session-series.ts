import { requireEpoch, requireExactKeys, requireExactOptionalKeys, requireOneOf, requirePositiveInteger, requireRecord, requireString } from '../exact-object-decoding.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import type { GroupRef } from '../group-types.ts';
import type { WeeklySeriesSchedule } from './weekly-series-schedule.ts';

export interface SeriesEdit {
    readonly scope: 'date' | 'future';
    readonly ordinal: number;
    readonly schedule: WeeklySeriesSchedule | null;
}

export type SeriesCommand =
    | { readonly action: 'publish'; readonly liveStandby?: true; readonly schedule: WeeklySeriesSchedule; readonly displayName: string; readonly capacity: number }
    | { readonly action: 'edit'; readonly edit: SeriesEdit; readonly previewId: string }
    | { readonly action: 'offer-host'; readonly ordinal: number; readonly recipientId: string }
    | { readonly action: 'accept-host'; readonly ordinal: number; readonly offerId: string };

export interface SeriesOccurrence {
    readonly ordinal: number;
    readonly roomRef: GroupRef;
    readonly localDate: string;
    readonly startsAtEpochMs: number;
    readonly cancelled: boolean;
    readonly exception: boolean;
}

export interface SeriesView {
    readonly liveStandby?: true;
    readonly seriesId: string;
    readonly revision: number;
    readonly displayName: string;
    readonly capacity: number;
    readonly schedule: WeeklySeriesSchedule;
    readonly occurrences: readonly SeriesOccurrence[];
}

export interface SeriesPreview {
    readonly previewId: string;
    readonly changes: readonly {
        readonly ordinal: number;
        readonly roomRef: GroupRef;
        readonly outcome: 'create' | 'reschedule' | 'cancel' | 'protected' | 'exception' | 'unchanged';
        readonly bookings: number;
        readonly before: number | null;
        readonly after: number | null;
    }[];
}

export interface SeriesHostView {
    readonly canManageSeries: boolean;
    readonly hostId: string;
    readonly offer: { readonly recipientId: string; readonly offerId: string; readonly expiresAtEpochMs: number } | null;
}

export function decodeLiveStandby(value: unknown): { readonly liveStandby?: true } {
    if (value === undefined) return {};
    if (value !== true) throw new TypeError('Invalid live standby setting.');
    return { liveStandby: true };
}

export function decodeWeeklySchedule(value: unknown): WeeklySeriesSchedule {
    const row = requireRecord(value, 'Weekly schedule');
    requireExactKeys(row, ['firstDate', 'endDate', 'localTime', 'timeZone'], 'Weekly schedule');
    const { firstDate, endDate, localTime, timeZone } = row;
    requireString(firstDate, 'First date');
    requireString(endDate, 'Last date');
    requireString(localTime, 'Weekly time');
    requireString(timeZone, 'Series time zone');
    return { firstDate, endDate, localTime, timeZone };
}

export function decodeSeriesEdit(value: unknown): SeriesEdit {
    const row = requireRecord(value, 'Series edit');
    requireExactKeys(row, ['scope', 'ordinal', 'schedule'], 'Series edit');
    requirePositiveInteger(row.ordinal, 'First occurrence');
    return { scope: requireOneOf(row.scope, ['date', 'future'] as const, 'Edit scope'), ordinal: Number(row.ordinal),
        schedule: row.schedule === null ? null : decodeWeeklySchedule(row.schedule) };
}

export function decodeSeriesCommand(value: unknown): SeriesCommand {
    const row = requireRecord(value, 'Series command');
    const action = requireOneOf(row.action, ['publish', 'edit', 'offer-host', 'accept-host'] as const, 'Series action');
    if (action === 'publish') {
        requireExactOptionalKeys({ value: row, required: ['action', 'schedule', 'capacity', 'displayName'], optional: ['liveStandby'], label: 'Series publication' });
        requireEpoch(row.capacity, 'Series date capacity');
        requireString(row.displayName, 'Series name');
        if (row.capacity < 2 || row.capacity > 64 || row.displayName.length > 128) throw new TypeError('Invalid series capacity or name.');
        return { action, ...decodeLiveStandby(row.liveStandby), capacity: row.capacity, displayName: row.displayName, schedule: decodeWeeklySchedule(row.schedule) };
    }
    if (action === 'edit') {
        requireExactKeys(row, ['action', 'edit', 'previewId'], 'Confirm series edit');
        return { action, edit: decodeSeriesEdit(row.edit), previewId: assertValidRallarRouteId(row.previewId) };
    }
    requirePositiveInteger(row.ordinal, 'Host occurrence');
    if (action === 'offer-host') {
        requireExactKeys(row, ['action', 'ordinal', 'recipientId'], 'Offer date host');
        return { action, ordinal: Number(row.ordinal), recipientId: assertValidRallarRouteId(row.recipientId) };
    }
    requireExactKeys(row, ['action', 'ordinal', 'offerId'], 'Accept date host');
    return { action, ordinal: Number(row.ordinal), offerId: assertValidRallarRouteId(row.offerId) };
}
