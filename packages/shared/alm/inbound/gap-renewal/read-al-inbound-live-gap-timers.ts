import { AL_DELIVERY_CARRIERS } from '../../../al-contracts/al-control-value-codec.ts';
import type { QueueBoxResourceEntryRepository, ResourceInboxWorkPage } from '../../../queuebox/queue-box-types.ts';
import { EntityStatus } from '../../../queuebox/ResourceEntry.ts';
import { resolveALWorkEntryDueAtMs } from '../../work/read-al-work-ready-at.ts';
import type { ALInboundGapRenewalEffect } from '../al-inbound-admission-store.ts';
import {
    decodeALInboundWorkEntry,
    toALInboundWorkType,
    type ALPersistedInboundEffect
} from '../al-inbound-work-entry.ts';

const AL_INBOUND_GAP_TIMER_PAGE_SIZE = 100;
/**
 * A lane running a timer moves its row between statuses while another lane reads them one status at a time: retrying
 * rows are read again after the reserved ones, so a row released or claimed between two reads is still found.
 */
const STATUS_READ_ORDER: readonly EntityStatus[] = [
    EntityStatus.NEW,
    EntityStatus.RETRY,
    EntityStatus.RESERVED,
    EntityStatus.RETRY
];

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
    /** Running now, due, or already run once: a waiting one is released to run again later. */
    readonly due: boolean;
}

/**
 * The track's timers still to run, on every carrier's lane of the namespace: key-ordered passes over each lane's
 * pending, retrying and reserved rows, so its cost grows with the namespace's unfinished inbound work.
 */
export async function readALInboundLiveGapTimers(
    input: ReadALInboundLiveGapTimersInput
): Promise<readonly ALInboundLiveGapTimer[]> {
    const timers = new Map<string, ALInboundLiveGapTimer>();
    for (const carrier of AL_DELIVERY_CARRIERS) {
        for (const status of STATUS_READ_ORDER) {
            await readTimers(input, { typeId: toALInboundWorkType(input.namespace, carrier), status }, timers);
        }
    }
    return [...timers.values()];
}

async function readTimers(
    input: ReadALInboundLiveGapTimersInput,
    scope: Readonly<{ typeId: string; status: EntityStatus; }>,
    timers: Map<string, ALInboundLiveGapTimer>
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
                timers.set(effect.effectId, {
                    effect,
                    payload,
                    due: entry.status !== EntityStatus.NEW || resolveALWorkEntryDueAtMs(entry) <= input.nowMs
                });
            }
        }
        cursor = page.nextCursor;
    }
    while (cursor !== null);
}
