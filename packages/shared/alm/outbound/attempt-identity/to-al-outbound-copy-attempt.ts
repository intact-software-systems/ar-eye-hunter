import type { ResourceEntry } from '../../../queuebox/ResourceEntry.ts';

/** What one claimed attempt says of the copy it sends. */
export interface ALOutboundCopyAttempt {
    /** When the copy's work row was created. */
    readonly plannedAtMs: number;
    /** Whether no earlier attempt on the copy failed. */
    readonly firstAttempt: boolean;
}

export function toALOutboundCopyAttempt(entry: Pick<ResourceEntry, 'audit' | 'dequeueAudit'>): ALOutboundCopyAttempt {
    return {
        plannedAtMs: entry.audit.createdTs.toZonedDateTime('UTC').epochMilliseconds,
        firstAttempt: entry.dequeueAudit.attempts <= 1
    };
}
