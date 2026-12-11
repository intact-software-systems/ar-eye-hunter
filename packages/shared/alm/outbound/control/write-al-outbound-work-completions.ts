import { EntityStatus } from '../../../queuebox/ResourceEntry.ts';
import type { ALAdmissionWorkWriteContext } from '../../al-admission-work-backend.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALOutboundEndedSend } from '../admission/sequencing/to-al-outbound-priors-past-superseded.ts';
import { toALOutboundWorkKey } from '../al-outbound-work-entry.ts';
import type { ALOutboundFirstHopWaitSnapshot } from '../first-hop/compute-al-outbound-first-hop-wait.ts';
import {
    toALOutboundAckTimeoutEffectId,
    toALOutboundFirstHopTimeoutEffectId
} from '../to-al-outbound-effect-id.ts';

/** The current timers of the receipt and the first-hop wait a commit ends; each is given only when that commit ends it. */
export function toALOutboundEndedTimeoutEffectIds(
    endedReceipt: ALOutboundPendingAckSnapshot | undefined,
    endedWait: ALOutboundFirstHopWaitSnapshot | undefined
): readonly string[] {
    return [
        ...(endedReceipt === undefined ? [] : [toALOutboundAckTimeoutEffectId(endedReceipt)]),
        ...(endedWait === undefined ? [] : [toALOutboundFirstHopTimeoutEffectId(endedWait)])
    ];
}

/**
 * The timer of an open receipt that a dispatch's re-tracking replaces: its commit writes the timer of the moved deadline,
 * and this one would otherwise fire at the old deadline only to find the deadline moved. A re-tracking that names the
 * same deadline, or a dispatch that opens the receipt, replaces nothing.
 */
export function toALOutboundSupersededAckTimeoutEffectIds(
    current: ALOutboundPendingAckSnapshot | undefined,
    tracked: Pick<ALOutboundPendingAckSnapshot, 'msgId' | 'attempts' | 'deadlineAtMs'>
): readonly string[] {
    const superseded = current === undefined ? undefined : toALOutboundAckTimeoutEffectId(current);
    return superseded === undefined || superseded === toALOutboundAckTimeoutEffectId(tracked) ? [] : [superseded];
}

/**
 * Completes each waiting timer of a receipt or a first-hop wait a commit ends, and of a receipt deadline a dispatch's
 * re-tracking moves. Left pending, a timer would find nothing to retry at its deadline, and until then it holds a slot
 * of the key-ordered claim page. The deadline batch it replaces also cleared a complete receipt row; that row now waits
 * for its expiry, which every reader treats as ended. A timer a batch already leased is left to that batch, which finds
 * what it waited on ended.
 */
export async function writeALOutboundWorkCompletions(
    tx: ALAdmissionWorkWriteContext,
    namespace: string,
    effectIds: readonly string[]
): Promise<void> {
    for (const effectId of effectIds) {
        const entry = await tx.readWork(toALOutboundWorkKey(namespace, effectId));
        if (entry?.status === EntityStatus.NEW || entry?.status === EntityStatus.RETRY) {
            tx.writeWork({ ...entry, status: EntityStatus.COMPLETED });
        }
    }
}

/**
 * Completes each send of a message a latest-wins admission superseded before a carrier took it. The commit already
 * re-read each one and found it as its read did, and held by no lease (`readEndedSendIssues`), so it writes that row.
 */
export function writeALOutboundEndedSends(
    tx: ALAdmissionWorkWriteContext,
    sends: readonly ALOutboundEndedSend[]
): void {
    for (const send of sends) {
        tx.writeWork({ ...send.observed, status: EntityStatus.COMPLETED });
    }
}
