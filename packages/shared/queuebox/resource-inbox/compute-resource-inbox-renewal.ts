import type { Temporal } from '@js-temporal/polyfill';

import { hasSameResourceEntryValue } from '../resource-entry-observations.ts';
import {
    EntityStatus,
    isExpiredResourceEntry,
    toKeyAsString,
    type ResourceEntry,
    type ResourceEntryKeyString
} from '../ResourceEntry.ts';

/** A renewal's stamp, from the store's own clock, and how long past it a row must live to be renewed. */
export interface ResourceInboxRenewalTerms {
    readonly renewedAt: Temporal.Instant;
    readonly outliveTs: Temporal.Duration;
}

/** Each renewal names a distinct row: a claim holds one snapshot of its row. */
export function toValidatedResourceInboxRenewals(observed: readonly ResourceEntry[]): readonly ResourceEntry[] {
    const keys = new Set(observed.map((entry) => toKeyAsString(entry.key)));
    if (keys.size !== observed.length) {
        throw new TypeError('Queue renewals contain a duplicate key');
    }
    return observed;
}

/**
 * The row with its reservation renewed at `renewedAt`, or undefined where the claim is lost: the row is gone, no
 * longer RESERVED exactly as the claim observed it, or expired by `outliveTs` past the renewal. The caller names a
 * span past its new lease end, so the claim lapses while the row lives and another owner can still take it (rulings 9
 * and 10, D1112); a row expiring at that bound itself is refused, since it is expired from that instant.
 */
export function computeResourceInboxRenewal(
    current: ResourceEntry | undefined,
    observed: ResourceEntry,
    { renewedAt, outliveTs }: ResourceInboxRenewalTerms
): ResourceEntry | undefined {
    if (
        current === undefined ||
        current.status !== EntityStatus.RESERVED ||
        isExpiredResourceEntry(current, renewedAt.add(outliveTs)) ||
        !hasSameResourceEntryValue(current, observed)
    ) {
        return undefined;
    }
    return { ...current, dequeueAudit: { ...current.dequeueAudit, startTs: renewedAt } };
}

/** Every observed row the renewal renews that is still reserved as observed in the rows `getCurrent` holds. */
export function computeResourceInboxRenewals(
    observed: readonly ResourceEntry[],
    getCurrent: (key: ResourceEntryKeyString) => ResourceEntry | undefined,
    renewal: ResourceInboxRenewalTerms
): readonly ResourceEntry[] {
    return toValidatedResourceInboxRenewals(observed).flatMap((entry) =>
        computeResourceInboxRenewal(getCurrent(toKeyAsString(entry.key)), entry, renewal) ?? []
    );
}
