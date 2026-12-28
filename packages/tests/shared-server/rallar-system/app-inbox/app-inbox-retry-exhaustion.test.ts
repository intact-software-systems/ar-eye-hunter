import {
    describe,
    expect,
    it
} from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import {
    createAppInboxRetryFinalizer,
    recordAppInboxRetryExhaustionTiming
} from '@shared-server/rallar-system/app-inbox/app-inbox-retry-finalization.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import {
    ResourceInboxLostReservationError,
    type ResourceInboxReservationObservationRequest,
    type ResourceInboxReservationObservationResult,
    type ResourceInboxReservationRequest
} from '@shared/queuebox/queue-box-types.ts';
import {
    createDefaultResourceInboxDequeuer,
    type ResourceInboxRetryExhaustion
} from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { ResourceInboxCompletionNotifications } from '@shared/queuebox/resource-inbox/resource-inbox-completion-notifications.ts';
import {
    EntityStatus,
    toKeyAsString,
    type Key,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import {
    createAtomicHarness,
    createResilience,
    dequeueExhaustedAtomicEntry,
    toExhaustion,
    toPersistedAppInboxResource,
    toRecovery
} from './test-support/app-inbox-transaction-test-runtime.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from './test-support/test-app-inbox-finished-retention.ts';

const NOW_EPOCH_MS = Date.parse('2026-07-22T12:00:00.000Z');

describe('AppInbox retry exhaustion', () => {
    it('names no trace on the transaction line of a retry exhaustion, which holds the entry and no decoded message', async () => {
        const timing: RallarTimingEvent[] = [];
        const harness = createAtomicHarness({ attempts: 20 });
        const finalizeRetry = createAppInboxRetryFinalizer({
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            database: harness.database.sql,
            timing: (event) => timing.push(event)
        });

        await finalizeRetry(toExhaustion(harness.entry));

        expect(timing.map((event) => event.operation)).toEqual(['transaction']);
        expect(timing[0]).not.toHaveProperty('traceId');
    });

    it('names no trace on the retry-exhaustion telemetry line, which holds the entry and no decoded message', () => {
        const timing: RallarTimingEvent[] = [];
        const harness = createAtomicHarness({ attempts: 20 });

        recordAppInboxRetryExhaustionTiming((event) => timing.push(event), toExhaustion(harness.entry));

        expect(timing.map((event) => [event.component, event.operation, event.requestId])).toEqual([
            ['app-inbox-handler', 'retry-exhaustion', harness.entry.key.resourceId]
        ]);
        expect(timing[0]).not.toHaveProperty('traceId');
    });

    it('persists attempt-20 diagnostics and FAILED completion in one transaction', async () => {
        const harness = createAtomicHarness({ attempts: 20 });
        const telemetry: ResourceInboxRetryExhaustion[] = [];
        const releasedEntryKeys: Key[] = [];
        const onRetryExhausted = createAppInboxRetryFinalizer({
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            database: harness.database.sql
        });
        let reserved = false;
        function reserveEntries(request: ResourceInboxReservationObservationRequest): Promise<ResourceInboxReservationObservationResult>;
        function reserveEntries(request: ResourceInboxReservationRequest): Promise<Map<Key, ResourceEntry>>;
        async function reserveEntries(
            request: ResourceInboxReservationRequest | ResourceInboxReservationObservationRequest
        ): Promise<Map<Key, ResourceEntry> | ResourceInboxReservationObservationResult> {
            if ('reservationObservation' in request) {
                throw new Error('This fixture exercises ordinary reservations only');
            }

            if (reserved) {
                return new Map();
            }
            reserved = true;
            return new Map([[harness.entry.key, harness.entry]]);
        }
        const controller = createDefaultResourceInboxDequeuer<Key>({
            repository: {
                isAnyEntryToLock: async () => true,
                reserveEntries,

                reserveTimeoutEntries: async () => new Map(),
                reserveOverdueRetryEntries: async () => new Map(),
                reserveRetryExhaustionFinalizations: async () => new Map(),
                releaseEntries: async (releases) => {
                    releasedEntryKeys.push(...releases.map((release) => release.entry.key));
                    return new Map();
                }
            },
            typesToDequeue: () => new Set([EnqueuedType.APP_INBOX]),
            newLaneClaimOrder: 'queue',
            maxToReserve: () => 1,
            maxNumToDequeue: 1,
            resilience: createResilience(),
            options: {
                nowEpochMs: () => NOW_EPOCH_MS,
                jitterUnit: () => 0.5,
                onRetryExhausted,
                onRetryExhaustionTelemetry: (event) => {
                    if ('exhaustedAtEpochMs' in event) {
                        telemetry.push(event);
                    }
                }
            }
        });

        await controller.dequeueForCompute(async () => {
            throw Object.assign(new Error('conditional write lost secret=password-123'), {
                code: 'runtime-state-write-conflict'
            });
        });

        expect(releasedEntryKeys).toEqual([]);
        expect(harness.database.beginCalls).toBe(1);
        expect(harness.database.state.inbox.get(toKeyAsString(harness.entry.key))?.status).toBe(
            EntityStatus.FAILED
        );
        const stored = harness.database.state.results.get(toKeyAsString(harness.entry.key));
        expect(stored?.status).toBe(EntityStatus.FAILED);
        expect(JSON.parse(stored!.resource)).toEqual({
            type: 'app-inbox-failure',
            code: 'app-inbox-retry-exhausted',
            status: 503,
            message: 'AppInbox processing exhausted its retry budget',
            issues: null,
            denial: null,
            retry: {
                kind: 'exhausted',
                attempts: 20,
                lane: 'NEW',
                queueAgeMs: expect.any(Number),
                dueAgeMs: expect.any(Number)
            }
        });
        expect(telemetry).toEqual([
            expect.objectContaining({
                maxAttempts: 20,
                reservationAttempt: 20,
                lane: 'NEW',
                classification: 'retryable',
                exhausted: true,
                queueAgeMs: expect.any(Number),
                dueAgeMs: expect.any(Number)
            })
        ]);
        expect(stored?.resource).not.toContain('password-123');
    });

    it.each(
        [
            {
                name: 'corrupt outer JSON',
                resource: '{"secret":"outer-password"'
            },
            {
                name: 'corrupt nested command JSON',
                resource: JSON.stringify({
                    payload: {
                        typeId: AppInboxType.GROUP_CREATE,
                        resource: '{"secret":"nested-password"'
                    }
                })
            },
            {
                name: 'missing outer dispatch type',
                resource: toPersistedAppInboxResource({
                    nestedType: AppInboxType.GROUP_CREATE
                })
            },
            {
                name: 'known outer and nested operation mismatch',
                resource: toPersistedAppInboxResource({
                    outerType: AppInboxType.GROUP_UPDATE,
                    nestedType: AppInboxType.GROUP_CREATE
                })
            },
            {
                name: 'missing nested command type',
                resource: toPersistedAppInboxResource({
                    outerType: AppInboxType.GROUP_CREATE
                })
            },
            {
                name: 'durable queue topic mismatch',
                resource: toPersistedAppInboxResource({
                    outerType: AppInboxType.GROUP_CREATE,
                    nestedType: AppInboxType.GROUP_CREATE
                }),
                topicId: 'app-inbox.client-state'
            },
            {
                name: 'valid outer nested and topic agreement',
                resource: toPersistedAppInboxResource({
                    outerType: AppInboxType.GROUP_CREATE,
                    nestedType: AppInboxType.GROUP_CREATE
                })
            },
            {
                name: 'valid topology config outer nested and topic agreement',
                resource: toPersistedAppInboxResource({
                    outerType: AppInboxType.TOPOLOGY_CONFIG_PUT,
                    nestedType: AppInboxType.TOPOLOGY_CONFIG_PUT
                })
            },
            {
                name: 'unknown removed outer dispatch type',
                resource: toPersistedAppInboxResource({
                    outerType: 'REMOVED_GROUP_OPERATION_password',
                    nestedType: AppInboxType.GROUP_CREATE
                })
            },
            {
                name: 'unknown removed nested command type',
                resource: toPersistedAppInboxResource({
                    outerType: AppInboxType.GROUP_CREATE,
                    nestedType: 'REMOVED_GROUP_OPERATION_password'
                })
            }
        ].flatMap((testCase) => [
            { ...testCase, lane: 'initial' as const, attempts: 20 },
            { ...testCase, lane: 'recovery' as const, attempts: 21 }
        ])
    )(
        'atomically finalizes $lane exhaustion with $name',
        async ({ resource, topicId, lane, attempts }) => {
            const harness = createAtomicHarness({
                attempts,
                entryResource: resource,
                entryTopicId: topicId
            });
            const finalizeRetry = createAppInboxRetryFinalizer({
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                database: harness.database.sql
            });
            if (lane === 'initial') {
                await finalizeRetry(toExhaustion(harness.entry));
            }
            else {
                await finalizeRetry(toRecovery(harness.entry, attempts));
            }

            const stored = harness.database.state.results.get(toKeyAsString(harness.entry.key));
            expect(harness.database.beginCalls).toBe(1);
            expect(harness.database.state.inbox.get(toKeyAsString(harness.entry.key))?.status).toBe(
                EntityStatus.FAILED
            );
            expect(
                harness.database.state.inbox.get(toKeyAsString(harness.entry.key))?.dequeueAudit.attempts
            ).toBe(attempts);
            expect(stored?.status).toBe(EntityStatus.FAILED);
            expect(JSON.parse(stored!.resource)).toMatchObject({
                type: 'app-inbox-failure',
                code: 'app-inbox-retry-exhausted',
                retry: {
                    attempts: 20,
                    lane: lane === 'initial' ? 'NEW' : 'FINALIZATION'
                }
            });
            expect(stored?.resource).not.toContain('password');
        }
    );

    it.each(['initial', 'recovery'] as const)(
        'publishes one completion for an entry the %s lane finalizes as exhausted',
        async (lane) => {
            const harness = createAtomicHarness({ attempts: lane === 'initial' ? 20 : 21 });
            const completionNotifications = new CountingCompletionNotifications();

            await dequeueExhaustedAtomicEntry({ harness, lane, options: { completionNotifications } });

            expect(harness.database.state.inbox.get(toKeyAsString(harness.entry.key))?.status).toBe(
                EntityStatus.FAILED
            );
            expect(completionNotifications.published).toEqual([harness.entry.key.resourceId]);
        }
    );

    it('rolls back a lost recovery reservation and finalizes its successor', async () => {
        const harness = createAtomicHarness({ attempts: 21, loseReservation: true });
        const recover = createAppInboxRetryFinalizer({
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            database: harness.database.sql
        });

        await expect(recover(toRecovery(harness.entry, 21))).rejects.toBeInstanceOf(
            ResourceInboxLostReservationError
        );
        expect(harness.database.state.results.size).toBe(0);
        expect(harness.database.state.inbox.get(toKeyAsString(harness.entry.key))?.status).toBe(
            EntityStatus.RESERVED
        );

        const attempt22 = harness.database.reclaimFinalization();
        harness.database.loseReservation = false;
        await recover(toRecovery(attempt22, 22));

        const stored = harness.database.state.results.get(toKeyAsString(harness.entry.key));
        expect(harness.database.beginCalls).toBe(2);
        expect(harness.database.state.inbox.get(toKeyAsString(harness.entry.key))?.status).toBe(
            EntityStatus.FAILED
        );
        expect(JSON.parse(stored!.resource)).toMatchObject({
            type: 'app-inbox-failure',
            code: 'app-inbox-retry-exhausted',
            retry: {
                attempts: 20,
                lane: 'FINALIZATION'
            }
        });
    });
});

class CountingCompletionNotifications extends ResourceInboxCompletionNotifications {
    readonly published: string[] = [];

    constructor() {
        super(createDefaultTimers());
    }

    override publish(
        key: ResourceInboxCompletionNotifications.Identity,
        awaitability: ResourceInboxCompletionNotifications.Awaitability
    ): void {
        this.published.push(key.resourceId);
        super.publish(key, awaitability);
    }
}
