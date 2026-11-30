import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import { requireEpoch, requireExactKeys, requireOneOf, requireRecord, requireString } from '../exact-object-decoding.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { decodeWeeklySchedule, type SeriesHostView, type SeriesPreview, type SeriesView } from './group-session-series.ts';

function positive(value: unknown, label: string): number {
    requireEpoch(value, label);
    if (!value) throw new TypeError(label + ' must be positive.');
    return value;
}

function nullableInstant(value: unknown): number | null {
    if (value === null) return null;
    requireEpoch(value, 'Occurrence time');
    return value;
}

export function decodeSeriesView(value: unknown): SeriesView {
    const row = requireRecord(value, 'Series');
    requireExactKeys(row, ['seriesId', 'revision', 'displayName', 'capacity', 'schedule', 'occurrences'], 'Series');
    requireString(row.displayName, 'Series title');
    if (!Array.isArray(row.occurrences)) throw new TypeError('Invalid series dates.');
    const occurrences = row.occurrences.map(value => {
        const date = requireRecord(value, 'Occurrence');
        requireExactKeys(date, ['ordinal', 'roomRef', 'localDate', 'startsAtEpochMs', 'cancelled', 'exception'], 'Occurrence');
        requireString(date.localDate, 'Occurrence date');
        requireEpoch(date.startsAtEpochMs, 'Occurrence start');
        if (typeof date.cancelled !== 'boolean' || typeof date.exception !== 'boolean') throw new TypeError('Invalid occurrence flags.');
        return { ordinal: positive(date.ordinal, 'Occurrence ordinal'), roomRef: decodeExactGroupRef(date.roomRef, 'Occurrence room'),
            localDate: date.localDate, startsAtEpochMs: date.startsAtEpochMs, cancelled: date.cancelled, exception: date.exception };
    });
    if (new Set(occurrences.map(item => item.ordinal)).size !== occurrences.length ||
        new Set(occurrences.map(item => item.roomRef.groupId)).size !== occurrences.length) throw new TypeError('Duplicate series occurrence.');
    return { seriesId: assertValidRallarRouteId(row.seriesId), revision: positive(row.revision, 'Series revision'), displayName: row.displayName,
        capacity: positive(row.capacity, 'Occurrence capacity'), schedule: decodeWeeklySchedule(row.schedule), occurrences };
}

export function decodeSeriesPreview(value: unknown): SeriesPreview {
    const row = requireRecord(value, 'Series edit preview');
    requireExactKeys(row, ['previewId', 'changes'], 'Series edit preview');
    if (!Array.isArray(row.changes)) throw new TypeError('Invalid occurrence changes.');
    return { previewId: assertValidRallarRouteId(row.previewId), changes: row.changes.map(value => {
        const change = requireRecord(value, 'Occurrence change');
        requireExactKeys(change, ['ordinal', 'roomRef', 'outcome', 'bookings', 'before', 'after'], 'Occurrence change');
        requireEpoch(change.bookings, 'Affected bookings');
        return { ordinal: positive(change.ordinal, 'Occurrence ordinal'), roomRef: decodeExactGroupRef(change.roomRef, 'Occurrence room'),
            outcome: requireOneOf(change.outcome, ['create', 'reschedule', 'cancel', 'protected', 'exception', 'unchanged'] as const, 'Occurrence change'),
            bookings: change.bookings, before: nullableInstant(change.before), after: nullableInstant(change.after) };
    }) };
}

export function decodeSeriesHostView(value: unknown): SeriesHostView {
    const row = requireRecord(value, 'Date host');
    requireExactKeys(row, ['canManageSeries', 'hostId', 'offer'], 'Date host');
    const hostId = assertValidRallarRouteId(row.hostId);
    const canManageSeries = row.canManageSeries;
    if (typeof canManageSeries !== 'boolean') throw new TypeError('Invalid series management permission.');
    if (row.offer === null) return { canManageSeries, hostId, offer: null };
    const offer = requireRecord(row.offer, 'Host offer');
    requireExactKeys(offer, ['recipientId', 'offerId', 'expiresAtEpochMs'], 'Host offer');
    requireEpoch(offer.expiresAtEpochMs, 'Host offer expiry');
    return { canManageSeries, hostId, offer: { recipientId: assertValidRallarRouteId(offer.recipientId),
        offerId: assertValidRallarRouteId(offer.offerId), expiresAtEpochMs: offer.expiresAtEpochMs } };
}
