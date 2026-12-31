import type { ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import { resolveALOutboundAttemptDispatchKind } from './al-outbound-attempt-identity.ts';

/** What one claimed attempt says of the copy it sends. */
export interface ALOutboundCopyAttempt {
    /** When the copy's work row was created. */
    readonly plannedAtMs: number;
    /** Whether the message's admission planned the copy and no earlier attempt on it failed: no resend, no retry. */
    readonly firstAttempt: boolean;
}

export function toALOutboundCopyAttempt(
    entry: Pick<ResourceEntry, 'audit' | 'dequeueAudit'>,
    attemptIdentity: string
): ALOutboundCopyAttempt {
    return {
        plannedAtMs: entry.audit.createdTs.toZonedDateTime('UTC').epochMilliseconds,
        firstAttempt: entry.dequeueAudit.attempts <= 1 &&
            resolveALOutboundAttemptDispatchKind(attemptIdentity) === 'admission-dispatch'
    };
}
