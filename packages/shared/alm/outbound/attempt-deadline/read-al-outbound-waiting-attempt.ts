import { EntityStatus } from '../../../queuebox/ResourceEntry.ts';
import type { ALOutboundAdmissionStore } from '../admission/al-outbound-admission-store.ts';
import { isPendingALOutboundWork, toALOutboundWorkKey } from '../al-outbound-work-entry.ts';
import {
    toALOutboundAttemptSends,
    type ALOutboundPlannedSendAttempt
} from '../to-al-outbound-effect-id.ts';

/** Where an attempt stands whose copies waited for their carrier; `other` when its rows are not those copies. */
export type ALOutboundWaitingAttempt =
    | Readonly<{ kind: 'held' | 'other'; }>
    | Readonly<{ kind: 'left'; firstLeftAtMs: number; }>;

/** Reads every copy of an attempt: whether all are queued still, and when the first left. */
export async function readALOutboundWaitingAttempt<TPrepared>(
    admissionStore: Pick<ALOutboundAdmissionStore<TPrepared>, 'namespace' | 'readWork'>,
    attempt: ALOutboundPlannedSendAttempt<TPrepared>
): Promise<ALOutboundWaitingAttempt> {
    const rows = await Promise.all(
        toALOutboundAttemptSends(attempt).map(({ effectId }) =>
            admissionStore.readWork(toALOutboundWorkKey(admissionStore.namespace, effectId))
        )
    );
    if (rows.length === 0 || rows.includes(undefined)) {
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
