import { Temporal } from '@js-temporal/polyfill';
import type { ResourceInboxWorkPage } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { Either } from '@shared/resilience/Either.ts';

import { PSqlFragment } from '../../postgres/p-sql-fragment.ts';
import type { PSqlResourceInboxReservationRepository } from './p-sql-resource-inbox-reservation-repository.ts';

export function resolveResourceInboxWorkPosition(
    position: string | null
): Either<TypeError, PSqlResourceInboxReservationRepository.WorkPosition | null> {
    if (position === null) {
        return Either.ofRight(null);
    }
    if (position.length > 128) {
        return Either.ofLeft(
            new TypeError('PostgreSQL queue work cursor exceeds its timestamp and row identity bound')
        );
    }
    const value = position.split('/');
    if (value.length !== 2) {
        return Either.ofLeft(
            new TypeError('PostgreSQL queue work cursor requires a timestamp and positive row identity')
        );
    }
    const issues = [...validateWorkPositionTimestamp(value[0]), ...validateWorkPositionRowId(value[1])];
    return issues.length > 0
        ? Either.ofLeft(new TypeError(issues.join('; ')))
        : Either.ofRight({ createdAt: value[0], rowId: BigInt(value[1]) });
}

/**
 * A `due` page's position: the last row's due time (its next time, or a reserved row's reservation start; empty for a
 * row with none), its expiry and its row identity.
 */
export function resolveResourceInboxDueWorkPosition(
    position: string | null
): Either<TypeError, PSqlResourceInboxReservationRepository.DueWorkPosition | null> {
    if (position === null) {
        return Either.ofRight(null);
    }
    const value = position.length > 192 ? [] : position.split('/');
    if (value.length !== 3) {
        return Either.ofLeft(
            new TypeError('PostgreSQL queue due cursor requires a due time, an expiry and a positive row identity')
        );
    }
    const issues = [
        ...(value[0] === '' ? [] : validateWorkPositionTimestamp(value[0])),
        ...validateWorkPositionTimestamp(value[1]),
        ...validateWorkPositionRowId(value[2])
    ];
    return issues.length > 0
        ? Either.ofLeft(new TypeError(issues.join('; ')))
        : Either.ofRight({ dueAt: value[0] === '' ? null : value[0], expireAt: value[1], rowId: BigInt(value[2]) });
}

function validateWorkPositionTimestamp(timestamp: string): string[] {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/u.test(timestamp)) {
        try {
            Temporal.PlainDateTime.from(timestamp);
            return [];
        }
        catch {
            // Falls through: the fields do not name a date and time.
        }
    }
    return ['PostgreSQL queue work cursor timestamp is invalid'];
}

function validateWorkPositionRowId(rowId: string): string[] {
    return !/^[1-9]\d{0,18}$/u.test(rowId) || BigInt(rowId) > 9_223_372_036_854_775_807n
        ? ['PostgreSQL queue work cursor requires a positive row identity within bigint range']
        : [];
}

/**
 * The rows after `position` in a `due` page's order. A pending page orders rows with no next time first, a reserved
 * page rows with no reservation start last, so a row without the time is compared apart from the rows that carry it.
 */
export function toResourceInboxDueWorkPageAfterPredicate(
    position: PSqlResourceInboxReservationRepository.DueWorkPosition | null,
    reserved: boolean
): PSqlFragment {
    if (position === null) {
        return PSqlFragment.of`true`;
    }
    const { dueAt, expireAt, rowId } = position;
    if (reserved) {
        return dueAt === null
            ? PSqlFragment.of`(start_ts is null
                and (expire_ts, ri_row_id) > (${expireAt}::timestamp, ${rowId}::bigint))`
            : PSqlFragment.of`(start_ts is null
                or (start_ts, expire_ts, ri_row_id) > (${dueAt}::timestamp, ${expireAt}::timestamp, ${rowId}::bigint))`;
    }
    return dueAt === null
        ? PSqlFragment.of`(next_ts is not null or ri_row_id > ${rowId}::bigint)`
        : PSqlFragment.of`(next_ts, ri_row_id) > (${dueAt}::timestamp, ${rowId}::bigint)`;
}

/**
 * The cursor a full `due` page names: its last row's place in the page's order, which is its due time (its next time,
 * or a reserved row's reservation start), its expiry and its row identity.
 */
export function toResourceInboxDueWorkPageNextCursor(
    request: ResourceInboxWorkPage.Request,
    entries: readonly ResourceEntry[]
): ResourceInboxWorkPage.Cursor | null {
    const last = entries.at(-1);
    if (last === undefined || entries.length < request.maxToRead) {
        return null;
    }
    const toTimestamp = (instant: Temporal.Instant) => instant.toZonedDateTimeISO('UTC').toPlainDateTime().toString();
    const dueTs = request.status === EntityStatus.RESERVED ? last.dequeueAudit.startTs : last.dequeueAudit.nextTs;
    return {
        typeId: request.typeId,
        status: request.status,
        position: `${dueTs === undefined ? '' : toTimestamp(dueTs)}/${toTimestamp(last.audit.expiryTs)}/${last.db!.id}`
    };
}
