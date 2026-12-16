import { AL_DELIVERY_CARRIERS } from '../../../al-contracts/al-control-value-codec.ts';
import type { QueueBoxResourceEntryRepository, ResourceInboxWorkPage } from '../../../queuebox/queue-box-types.ts';
import { EntityStatus, NOT_COMPLETED_RETRYABLE_STATUSES } from '../../../queuebox/ResourceEntry.ts';
import { resolveALWorkEntryDueAtMs } from '../../work/read-al-work-ready-at.ts';
import type { ALInboundGapRenewalEffect } from '../al-inbound-admission-store.ts';
import {
    decodeALInboundWorkEntry,
    toALInboundWorkType,
    type ALPersistedInboundEffect
} from '../al-inbound-work-entry.ts';

const AL_INBOUND_GAP_TIMER_PAGE_SIZE = 100;

export interface ReadALInboundLiveGapTimersInput {
    readonly workQueue: Pick<QueueBoxResourceEntryRepository, 'readWorkPage'>;
    readonly namespace: string;
    readonly trackKey: string;
    readonly nowMs: number;
    /** The timer reading, which is not counted. */
    readonly exceptEffectId: string;
}

/** One of the track's timers still to run. */
export interface ALInboundLiveGapTimer {
    readonly effect: ALPersistedInboundEffect;
    readonly payload: ALInboundGapRenewalEffect;
    /** Not running now, and due or already run once: a waiting one is released to run again later. */
    readonly due: boolean;
}

/**
 * The track's timers still to run, on every carrier's lane of the namespace: one key-ordered pass over
 * each lane's pending, retrying and reserved rows, so its cost grows with the namespace's unfinished inbound work.
 */
export async function readALInboundLiveGapTimers(
    input: ReadALInboundLiveGapTimersInput
): Promise<readonly ALInboundLiveGapTimer[]> {
    const timers: ALInboundLiveGapTimer[] = [];
    for (const carrier of AL_DELIVERY_CARRIERS) {
        for (const status of NOT_COMPLETED_RETRYABLE_STATUSES) {
            await readTimers(input, { typeId: toALInboundWorkType(input.namespace, carrier), status }, timers);
        }
    }
    return timers;
}

async function readTimers(
    input: ReadALInboundLiveGapTimersInput,
    scope: Readonly<{ typeId: string; status: EntityStatus; }>,
    timers: ALInboundLiveGapTimer[]
): Promise<void> {
    let cursor: ResourceInboxWorkPage.Cursor | null = null;
    do {
        const page: ResourceInboxWorkPage = await input.workQueue.readWorkPage({
            ...scope,
            maxToRead: AL_INBOUND_GAP_TIMER_PAGE_SIZE,
            order: 'key',
            cursor
        });
        for (const entry of page.entries) {
            if (entry.audit.expiryTs.epochMilliseconds <= input.nowMs) {
                continue;
            }
            const effect = decodeALInboundWorkEntry(entry, input.namespace);
            const payload = effect.payload;
            if (
                payload.kind === 'renew-gap' && payload.trackKey === input.trackKey &&
                effect.effectId !== input.exceptEffectId
            ) {
                timers.push({
                    effect,
                    payload,
                    due: entry.status === EntityStatus.RETRY ||
                        (entry.status === EntityStatus.NEW && resolveALWorkEntryDueAtMs(entry) <= input.nowMs)
                });
            }
        }
        cursor = page.nextCursor;
    }
    while (cursor !== null);
}
