import { Temporal } from '@js-temporal/polyfill';
import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

const FAILING_TYPE = 'test.exhausting-work';

describe('OutboxQueueReader exhausted rows', () => {
    it('counts and logs a row once under its type when its last attempt fails, and not while it retries', async () => {
        let nowMs = Date.now();
        const queue = new InMemoryQueueBox(new Map(), () => Temporal.Instant.fromEpochMilliseconds(nowMs));
        const reader = new OutboxQueueReader(queue, () => Temporal.Instant.fromEpochMilliseconds(nowMs));
        reader.onOutboxMessageDo(FAILING_TYPE, {
            onMessage: async () => {
                throw new Error('Delivery temporarily unavailable');
            }
        }, ['app-outbox.test']);
        const exhaustionLogs: [string, object][] = [];
        const warn = vi.spyOn(console, 'warn').mockImplementation((message: string, fields: object) => {
            if (message === 'Outbox row exhausted its attempts') {
                exhaustionLogs.push([message, fields]);
            }
        });
        onTestFinished(() => warn.mockRestore());
        const entry = await reader.enqueueIfAbsent(newALUntargetedMessage({
            createdAtEpochMs: nowMs,
            senderId: 'api-v1',
            route: newALRoute('app-outbox.test', 'test-scope', 'exhausting'),
            typeId: FAILING_TYPE,
            resource: {},
            options: { ttlMs: 300_000 }
        }));
        const resilience = createTwoAttemptResilience();

        await reader.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, resilience);
        expect((await queue.getItem(entry.key))?.status).toBe(EntityStatus.RETRY);
        expect(reader.getExhaustedRowCounts()).toEqual({});
        expect(exhaustionLogs).toEqual([]);

        nowMs += 120_000;
        await reader.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, resilience);
        expect((await queue.getItem(entry.key))?.status).toBe(EntityStatus.FAILED);
        expect(reader.getExhaustedRowCounts()).toEqual({ [FAILING_TYPE]: 1 });
        expect(exhaustionLogs).toEqual([
            ['Outbox row exhausted its attempts', { type: FAILING_TYPE, queue: 'APP_OUTBOX', attempts: 2 }]
        ]);
    });
});

function createTwoAttemptResilience(): ResourceInboxResilience {
    const duration = Temporal.Duration.from({ seconds: 10 });
    return ResourceInboxResilience.create({
        circuitBreakerPolicy: new CircuitBreakerPolicy(10, duration, duration, duration),
        retryPolicy: {
            maxAttempts: 2,
            delaysAfterAttemptMs: [60_000],
            maxDelayMs: 60_000,
            jitterRatio: 0,
            staleDueThresholdMs: 30_000
        },
        reservationLeaseMs: ResourceInboxResilience.DEFAULT_RESERVATION_LEASE_MS,
        isServerFailure: () => true
    });
}
