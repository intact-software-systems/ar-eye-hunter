import type { Temporal } from '@js-temporal/polyfill';

import { hasSameResourceEntryValue } from '../resource-entry-observations.ts';
import {
    EntityStatus,
    isExpiredResourceEntry,
    toKeyAsString,
    type ResourceEntry,
    type ResourceEntryKeyString
} from '../ResourceEntry.ts';

/** A renewal's stamp, from the store's own clock, and the lease it gives each row it renews. */
export interface ResourceInboxRenewalLease {
    readonly renewedAt: Temporal.Instant;
    readonly leaseTs: Temporal.Duration;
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
 * longer RESERVED exactly as the claim observed it, or expired by the new lease's end. A renewal never carries a lease
 * to its row's end, so the claim lapses while the row lives and another owner can still take it (ruled 2026-12-18,
 * D1112); a lease ending at the expiry itself is refused, since the row is expired from that instant.
 */
export function computeResourceInboxRenewal(
    current: ResourceEntry | undefined,
    observed: ResourceEntry,
    { renewedAt, leaseTs }: ResourceInboxRenewalLease
): ResourceEntry | undefined {
    if (
        current === undefined ||
        current.status !== EntityStatus.RESERVED ||
        isExpiredResourceEntry(current, renewedAt.add(leaseTs)) ||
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
    renewal: ResourceInboxRenewalLease
): readonly ResourceEntry[] {
    return toValidatedResourceInboxRenewals(observed).flatMap((entry) =>
        computeResourceInboxRenewal(getCurrent(toKeyAsString(entry.key)), entry, renewal) ?? []
    );
}
