import { EntityStatus } from '../../../queuebox/ResourceEntry.ts';
import type { ALOutboundAdmissionStore } from '../admission/al-outbound-admission-store.ts';
import { isPendingALOutboundWork, toALOutboundWorkKey } from '../al-outbound-work-entry.ts';
import { hasALOutboundAttemptSend, type ALOutboundMessageSendAttempt } from '../to-al-outbound-effect-id.ts';
import { toALOutboundPreparedFingerprint } from '../to-al-outbound-prepared-fingerprint.ts';

export interface ReadALOutboundWaitingAttemptInput<TPrepared> {
    readonly attempt: ALOutboundMessageSendAttempt;
    /** The sends the message is stored with, of every attempt. */
    readonly sendEffectIds: readonly string[];
    /** The copies the message would wait with now. */
    readonly preparedMessages: readonly TPrepared[];
}

/** Where an attempt stands whose copies waited for their carrier; `other` when it lacks a copy that would wait now. */
export type ALOutboundWaitingAttempt =
    | Readonly<{ kind: 'held' | 'other'; }>
    | Readonly<{ kind: 'left'; firstLeftAtMs: number; }>;

/**
 * Reads every copy the attempt was stored with: whether all are queued still, and when the first left. It may have more
 * than would wait now: a copy for a neighbour of a replaced layout stays the attempt's after that layout's time is over.
 */
export async function readALOutboundWaitingAttempt<TPrepared>(
    admissionStore: Pick<ALOutboundAdmissionStore<TPrepared>, 'namespace' | 'readWork'>,
    input: ReadALOutboundWaitingAttemptInput<TPrepared>
): Promise<ALOutboundWaitingAttempt> {
    const effectIds = input.sendEffectIds.filter((effectId) => hasALOutboundAttemptSend([effectId], input.attempt));
    const isAttemptWaiting = input.preparedMessages.length > 0 && input.preparedMessages.every((prepared) => {
        const suffix = `:${toALOutboundPreparedFingerprint(prepared)}`;
        return effectIds.some((effectId) => effectId.endsWith(suffix));
    });
    if (!isAttemptWaiting) {
        return { kind: 'other' };
    }
    const rows = await Promise.all(
        effectIds.map((effectId) => admissionStore.readWork(toALOutboundWorkKey(admissionStore.namespace, effectId)))
    );
    if (rows.includes(undefined)) {
        return { kind: 'other' };
    }
    if (rows.every((row) => row !== undefined && isPendingALOutboundWork(row))) {
        return { kind: 'held' };
    }
    const leftAtMs = rows.flatMap((row) =>
        row?.status === EntityStatus.COMPLETED && row.dequeueAudit.endTs !== undefined
            ? [row.dequeueAudit.endTs.epochMilliseconds]
            : []
    );
    return leftAtMs.length === 0 ? { kind: 'other' } : { kind: 'left', firstLeftAtMs: Math.min(...leftAtMs) };
}
