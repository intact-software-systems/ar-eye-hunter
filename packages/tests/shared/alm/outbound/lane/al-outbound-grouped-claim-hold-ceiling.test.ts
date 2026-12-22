import { Temporal } from '@js-temporal/polyfill';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { createDefaultALOutboundDequeueResilience } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { AL_WORK_CLAIM_HOLD_CEILING_MS } from '@shared/alm/work/al-work-claim-leases.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    OUTBOUND_LEASE_RECOVERY_BOUND_MS,
    runOutboundWorkTask
} from '../../outbound-runtime-test-fixture.ts';

const DEQUEUE_TYPE = 'WS_OUTBOX';
/** Longer than the hold ceiling, so every claim of the batch reaches the renewal that would lapse it. */
const HELD_AFTER_ADMISSION_MS = AL_WORK_CLAIM_HOLD_CEILING_MS + 10_000;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
    vi.useRealTimers();
});

function createDequeuedMessage(text: string): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route: { topicId: 'chat', resourceId: text, contextId: 'conversation-1' },
        toPeerId: 'peer-1',
        typeId: 'chat.private-text.v1',
        resource: { text },
        options: { ttlMs: 300_000 }
    });
}

describe('an outbound batch whose dequeued group is held past the work loop hold ceiling', () => {
    it('releases the row its group admitted early at the ceiling, and submits that row\'s send once', async () => {
        const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
        const settlements: ALDeliverySettlement[] = [];
        const lapseReleasedByDrain: number[] = [];
        const early = createDequeuedMessage('send-0');
        const held = createDequeuedMessage('send-1');
        let heldOnce = false;
        const runtime = createDefaultOutboundTestRuntime({
            outbox,
            stores: createDefaultOutboundTestStores(outbox),
            settlements: (settlement) => settlements.push(settlement),
            diagnostics: (event) => {
                if (event.kind === 'effect-drain' && event.lapseReleasedCount > 0) {
                    lapseReleasedByDrain.push(event.lapseReleasedCount);
                }
            },
            dequeue: { types: new Set([DEQUEUE_TYPE]), resilience: createDefaultALOutboundDequeueResilience() },
            planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ peer: 'receiver' }] }),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true }),
            // The second row's hand-over holds the group, and the batch, after the first row's admission settled.
            afterDequeueAdmission: async (msg) => {
                if (!heldOnce && msg.id.msgId === held.id.msgId) {
                    heldOnce = true;
                    await new Promise((resolve) => setTimeout(resolve, HELD_AFTER_ADMISSION_MS));
                }
            }
        });
        const earlyEntry = QueueBoxUtilities.toResourceEntryFromMsg(early, DEQUEUE_TYPE, Temporal.Now.instant());
        await outbox.enqueueIfAbsent(earlyEntry);
        await outbox.enqueueIfAbsent(QueueBoxUtilities.toResourceEntryFromMsg(held, DEQUEUE_TYPE, Temporal.Now.instant()));

        const batch = runOutboundWorkTask(runtime);
        await vi.advanceTimersByTimeAsync(AL_WORK_CLAIM_HOLD_CEILING_MS - 1_000);
        const earlyRowAtCeiling = (await outbox.getItem(earlyEntry.key))?.status;
        await vi.advanceTimersByTimeAsync(HELD_AFTER_ADMISSION_MS);
        await batch;
        await vi.advanceTimersByTimeAsync(OUTBOUND_LEASE_RECOVERY_BOUND_MS);
        await runOutboundWorkTask(runtime);
        await vi.advanceTimersByTimeAsync(1_000);

        const earlySends = settlements.filter((settlement) =>
            settlement.kind === 'attempt-settled' && settlement.outcome === 'sent' && settlement.msgId === early.id.msgId
        );
        expect({ earlyRowAtCeiling, earlySends: earlySends.length, lapseReleasedByDrain })
            .toEqual({ earlyRowAtCeiling: EntityStatus.COMPLETED, earlySends: 1, lapseReleasedByDrain: [1] });
    });
});
