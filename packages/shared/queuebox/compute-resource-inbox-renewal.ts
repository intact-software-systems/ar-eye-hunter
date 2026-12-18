import type { Temporal } from '@js-temporal/polyfill';

import { hasSameResourceEntryValue } from './resource-entry-observations.ts';
import { EntityStatus, isExpiredResourceEntry, toKeyAsString, type ResourceEntry } from './ResourceEntry.ts';

/** Each renewal names a distinct row: a claim holds one snapshot of its row. */
export function toValidatedResourceInboxRenewals(observed: readonly ResourceEntry[]): readonly ResourceEntry[] {
    const keys = new Set(observed.map((entry) => toKeyAsString(entry.key)));
    if (keys.size !== observed.length) {
        throw new TypeError('Queue renewals contain a duplicate key');
    }
    return observed;
}

/**
 * The row with its reservation renewed at `renewedAt`, or undefined where the claim is lost: the row is gone,
 * expired, or no longer RESERVED exactly as the claim observed it.
 */
export function computeResourceInboxRenewal(
    current: ResourceEntry | undefined,
    observed: ResourceEntry,
    renewedAt: Temporal.Instant
): ResourceEntry | undefined {
    if (
        current === undefined ||
        current.status !== EntityStatus.RESERVED ||
        isExpiredResourceEntry(current, renewedAt) ||
        !hasSameResourceEntryValue(current, observed)
    ) {
        return undefined;
    }
    return { ...current, dequeueAudit: { ...current.dequeueAudit, startTs: renewedAt } };
}
