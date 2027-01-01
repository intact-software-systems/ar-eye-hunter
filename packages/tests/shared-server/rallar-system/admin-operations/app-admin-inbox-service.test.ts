import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import type { PSqlParameter, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { decodeAdminPruneCommand, type AdminPruneCommand } from '@shared-server/rallar-system/admin-operations/inbox/admin-prune-command-codec.ts';
import {
    createAdminPruneIdempotencyIdentity,
    type AdminPruneIdempotencyIdentity,
    type AdminPruneIdempotencyIdentityInput
} from '@shared-server/rallar-system/admin-operations/inbox/admin-prune-inbox-identity.ts';
import { AppAdminInboxService, type AdminPruneAuthority } from '@shared-server/rallar-system/admin-operations/inbox/app-admin-inbox-service.ts';
import { decodeAdminPruneWork } from '@shared-server/rallar-system/admin-operations/prune/admin-prune-page-codec.ts';
import {
    ADMIN_PRUNE_AGGREGATE_TOPIC,
    decodeAdminPruneAggregate,
    toAdminPruneAggregateKey
} from '@shared-server/rallar-system/admin-operations/prune/admin-prune-progress.ts';
import { decodeAppInboxEnqueue } from '@shared-server/rallar-system/app-inbox/app-inbox-command-decoding.ts';
import { AppInboxIdempotencyConflictError } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import type { AppInboxResultRepository } from '@shared-server/rallar-system/app-inbox/app-inbox-persistence-ports.ts';
import { registerApplicationQueueReaderTasks } from '@shared-server/rallar-system/middleware/rallar-middleware-queue-registration.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import {
    ADMIN_PRUNE_EXPIRED_CATEGORIES,
    type AdminPruneExpiredCategory,
    type AdminPruneExpiredRequest
} from '@shared/api/admin-operations-types.ts';
import type { AdminPruneEnqueueResult } from '@shared/api/admin-rooms/decode-admin-prune-result.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { RallarCrdtJsonValue } from '@shared/crdt/mod.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { createAppInboxTestDatabase, type AppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    createResilience,
    TestResourceInbox,
    TestResourceInboxResults,
    waitForQueueEntry
} from '../group-state/inbox/group-state-inbox-test-runtime.ts';

const INITIAL_TIME_EPOCH_MS = 1_800_000_000_000;
const RETRY_EXPIRY_OFFSET_MS = 900_000;

interface AdminPruneConflictCase {
    readonly name: string;
    readonly session: AuthSession;
    readonly request: AdminPruneRequestFixture;
}

interface AdminPruneUnavailableCase {
    readonly name: string;
    readonly options: AdminInboxHarness.Options;
    readonly request: AdminPruneRequestFixture;
    readonly expectedCode: string;
}

interface MalformedAdminPruneResultCase {
    readonly name: string;
    readonly createResult: (result: AdminPruneEnqueueResult) => RallarCrdtJsonValue;
}

interface AdminPruneRequestFixture extends AdminPruneExpiredRequest {
    readonly requestId: string;
}

interface AdminPruneInput {
    readonly requestId: string;
    readonly request: AdminPruneExpiredRequest;
}

describe('AppAdminInboxService initial prune command', () => {
    it('normalizes defaults and captures volatile command facts once before enqueue', async () => {
        const harness = new AdminInboxHarness();
        const pending = harness.service.pruneExpired({
            traceId: 'trace-admin-prune-default',
            adminSession: createAdminSession('admin', 'admin-session'),
            requestId: 'default-prune-request',
            request: {}
        });

        await waitForQueueEntry(harness.queue);
        const command = await readOnlyCommand(harness.queue);

        expect(command).toMatchObject({
            jobId: expect.any(String),
            requestedBy: 'admin',
            requestedSessionId: 'admin-session',
            capturedAtEpochMs: INITIAL_TIME_EPOCH_MS,
            expireAtEpochMs: INITIAL_TIME_EPOCH_MS + RETRY_EXPIRY_OFFSET_MS,
            dryRun: true,
            categories: defaultAdminPruneCategories(),
            appData: null,
            pageSize: 25
        });
        expect(command.jobId.length).toBeGreaterThan(0);
        expect(harness.events.slice(0, 4)).toEqual([
            'semantic-identity-completed',
            'phase:semantic-identity',
            'now-callback',
            'retry-expiry-callback'
        ]);
        expect(harness.events.indexOf('semantic-identity-completed')).toBeLessThan(
            harness.events.indexOf('now-callback')
        );
        expect(harness.events.indexOf('semantic-identity-completed')).toBeLessThan(
            harness.events.indexOf('retry-expiry-callback')
        );
        expect(harness.identityInputs()).toEqual([{
            requestId: 'default-prune-request',
            requestedBy: 'admin',
            requestedSessionId: 'admin-session',
            categories: defaultAdminPruneCategories(),
            appData: null,
            dryRun: true
        }]);
        expect(harness.timingEvents).toContainEqual(
            expect.objectContaining({
                component: 'admin-prune-inbox',
                operation: 'semantic-identity',
                principalId: 'admin',
                sessionId: 'admin-session',
                details: expect.objectContaining({ semanticHash: expect.stringMatching(/^sha256:/u) })
            })
        );
        expect(harness.retryExpiryInputs()).toEqual([INITIAL_TIME_EPOCH_MS]);
        expect(harness.readWorkCounts()).toMatchObject({
            now: 1,
            expiry: 1,
            authority: 0,
            count: 0,
            transaction: 0
        });

        await dequeueInitialCommand(harness);
        await expect(pending).resolves.toMatchObject({ right: { status: 'dry-run' } });
        expect(harness.readWorkCounts().wake).toBe(1);
        expect(harness.timingEvents.map((event) => [event.operation, event.traceId])).toEqual([
            ['semantic-identity', 'trace-admin-prune-default'],
            ['read', 'trace-admin-prune-default'],
            ['compute', 'trace-admin-prune-default'],
            ['validate', 'trace-admin-prune-default']
        ]);
    });

    it('rejects app-data without a namespace before volatile or mutation work', async () => {
        const harness = new AdminInboxHarness();

        await expect(
            harness.service.pruneExpired({
                traceId: 'trace-test-fixture',
                adminSession: createAdminSession('admin', 'admin-session'),
                requestId: 'invalid-app-data-request',
                request: { categories: ['app-data'] }
            })
        ).rejects.toThrow('appData.namespace is required');

        expect(harness.readWorkCounts()).toEqual({
            now: 0,
            expiry: 0,
            authority: 0,
            count: 0,
            transaction: 0,
            wake: 0
        });
    });

    it('reuses a same-client same-session request without recapturing facts', async () => {
        const harness = new AdminInboxHarness();
        const request = {
            requestId: 'matching-replay',
            categories: ['runtime-state'] as const,
            dryRun: true
        };

        const first = await completePrune(
            harness,
            createAdminSession('admin', 'admin-session'),
            request
        );
        const firstCommand = await readOnlyCommand(harness.queue, 'matching-replay', 'admin');
        harness.advanceTime(60_000);
        const beforeReplay = harness.readWorkCounts();

        await expect(
            harness.service.pruneExpired({
                traceId: 'trace-test-fixture',
                adminSession: createAdminSession('admin', 'admin-session'),
                ...toPruneInput(request)
            })
        ).resolves.toEqual(first);

        expect(await readOnlyCommand(harness.queue, 'matching-replay', 'admin')).toEqual(firstCommand);
        expect(harness.readWorkCounts()).toEqual(beforeReplay);
    });

    it('reuses a same-client request after credential-session renewal', async () => {
        const harness = new AdminInboxHarness();
        const request = {
            requestId: 'renewed-session-replay',
            categories: ['runtime-state'] as const,
            dryRun: true
        };
        const first = await completePrune(
            harness,
            createAdminSession('admin', 'first-session'),
            request
        );
        const beforeReplay = harness.readWorkCounts();

        await expect(
            harness.service.pruneExpired({
                traceId: 'trace-test-fixture',
                adminSession: createAdminSession('admin', 'renewed-session'),
                ...toPruneInput(request)
            })
        ).resolves.toEqual(first);

        expect(harness.readWorkCounts()).toEqual(beforeReplay);
    });

    it('materializes volatile command facts only for the equal concurrent winner', async () => {
        const harness = new AdminInboxHarness();
        const request = {
            requestId: 'equal-concurrent-prune',
            categories: ['runtime-state'] as const,
            dryRun: true
        };
        const first = harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession: createAdminSession('admin', 'admin-session'),
            ...toPruneInput(request)
        });
        const contender = harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession: createAdminSession('admin', 'admin-session'),
            ...toPruneInput(request)
        });

        await waitForQueueEntry(harness.queue);
        expect(harness.readWorkCounts()).toMatchObject({ expiry: 1, now: 1 });
        await dequeueInitialCommand(harness);
        await expect(Promise.all([first, contender])).resolves.toHaveLength(2);

        expect(harness.readWorkCounts()).toMatchObject({ expiry: 1, count: 1 });
        expect(harness.transactionCount()).toBe(1);
    });

    it('preserves first-occurrence category order for fresh command and result facts', async () => {
        const harness = new AdminInboxHarness();
        const result = await completePrune(harness, createAdminSession('admin', 'admin-session'), {
            requestId: 'first-occurrence-order',
            categories: ['resource-inbox-results', 'runtime-state', 'resource-inbox-results'],
            dryRun: true
        });

        const command = await readOnlyCommand(harness.queue, 'first-occurrence-order', 'admin');
        expect(command.categories).toEqual(['resource-inbox-results', 'runtime-state']);
        expect(readAdminPruneResultCategories(result.right)).toEqual([
            'resource-inbox-results',
            'runtime-state'
        ]);
    });

    it('replays the first category order for the same reordered set', async () => {
        const harness = new AdminInboxHarness();
        const requestId = 'first-order-replay';
        await completePrune(harness, createAdminSession('admin', 'admin-session'), {
            requestId,
            categories: ['resource-inbox-results', 'runtime-state'],
            dryRun: true
        });
        const beforeReplay = harness.readWorkCounts();

        const replay = await harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession: createAdminSession('admin', 'admin-session'),
            requestId,
            request: {
                categories: ['runtime-state', 'resource-inbox-results'],
                dryRun: true
            }
        });

        expect(readAdminPruneResultCategories(replay.right)).toEqual([
            'resource-inbox-results',
            'runtime-state'
        ]);
        expect(harness.readWorkCounts()).toEqual(beforeReplay);
    });

    it.each<AdminPruneConflictCase>([
        {
            name: 'categories',
            session: createAdminSession('admin', 'admin-session'),
            request: { requestId: 'same-client-conflict', categories: ['resource-inbox'], dryRun: true }
        },
        {
            name: 'dry-run semantics',
            session: createAdminSession('admin', 'admin-session'),
            request: { requestId: 'same-client-conflict', categories: ['runtime-state'], dryRun: false }
        }
    ])(
        'rejects changed $name under an existing same-client request ID without new work',
        rejectsChangedAdminPruneRequest
    );

    it('uses a distinct key for another client with the same request ID', async () => {
        const harness = new AdminInboxHarness();
        const request = {
            requestId: 'client-scoped-request-id',
            categories: ['runtime-state'] as const,
            dryRun: true
        };

        await completePrune(harness, createAdminSession('admin-a', 'admin-a-session'), request);
        await completePrune(harness, createAdminSession('admin-b', 'admin-b-session'), request);

        expect(await listCommands(harness.queue, 'client-scoped-request-id')).toMatchObject([
            { requestedBy: 'admin-a', requestedSessionId: 'admin-a-session' },
            { requestedBy: 'admin-b', requestedSessionId: 'admin-b-session' }
        ]);
        expect(harness.readWorkCounts().count).toBe(2);
    });

    it(
        'isolates non-dry-run page and aggregate identities for two admins ' + 'sharing a request ID',
        async () => {
            const harness = new AdminInboxHarness({ waitForResult: false });
            const request = {
                requestId: 'cross-admin-page-isolation',
                categories: ['runtime-state'] as const,
                dryRun: false
            };
            const first = harness.service.pruneExpired({
                traceId: 'trace-test-fixture',
                adminSession: createAdminSession('admin-a', 'admin-a-session'),
                ...toPruneInput(request)
            });
            const second = harness.service.pruneExpired({
                traceId: 'trace-test-fixture',
                adminSession: createAdminSession('admin-b', 'admin-b-session'),
                ...toPruneInput(request)
            });

            await waitForQueueEntry(harness.queue);
            const engine = harness.createQueueEngine();
            await expect.poll(async () => {
                await engine.runOnce();
                return harness.database.outboxEntries.size;
            }).toBe(2);
            await Promise.all([first, second]);

            const commands = await listCommands(harness.queue, request.requestId);
            expect(commands).toHaveLength(2);
            expect(new Set(commands.map((command) => command.jobId)).size).toBe(2);
            expect(harness.database.outboxEntries.size).toBe(2);
            expect(
                new Set([...harness.database.outboxEntries.values()].map((entry) => entry.key.contextId))
                    .size
            ).toBe(2);
        }
    );

    it('isolates jobs for one admin sharing a request ID across app-data targets', async () => {
        const harness = new AdminInboxHarness({ waitForResult: false });
        const adminSession = createAdminSession('admin', 'admin-session');
        const requestId = 'cross-target-page-isolation';
        const first = harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession,
            requestId,
            request: {
                categories: ['app-data'],
                appData: { namespace: 'tenant-a', storeName: 'cache' },
                dryRun: false
            }
        });
        const second = harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession,
            requestId,
            request: {
                categories: ['app-data'],
                appData: { namespace: 'tenant-b', storeName: 'cache' },
                dryRun: false
            }
        });

        await waitForQueueEntry(harness.queue);
        const engine = harness.createQueueEngine();
        await expect.poll(async () => {
            await engine.runOnce();
            return harness.database.outboxEntries.size;
        }).toBe(2);
        await Promise.all([first, second]);

        const commands = await listCommands(harness.queue, requestId);
        expect(commands).toHaveLength(2);
        expect(new Set(commands.map((command) => command.jobId)).size).toBe(2);
        expect(harness.database.outboxEntries.size).toBe(2);
        expect(
            new Set([...harness.database.outboxEntries.values()].map((entry) => entry.key.contextId))
                .size
        ).toBe(2);
    });

    it('puts app-data details only on the app-data page of a mixed-category command', async () => {
        const harness = new AdminInboxHarness({ waitForResult: false });
        const pending = harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession: createAdminSession('admin', 'admin-session'),
            requestId: 'mixed-category-page-details',
            request: {
                categories: ['runtime-state', 'app-data'],
                appData: { namespace: 'tenant-a', storeName: 'cache' },
                dryRun: false
            }
        });

        await waitForQueueEntry(harness.queue);
        await dequeueInitialCommand(harness);
        await pending;

        const pages = [...harness.database.outboxEntries.values()]
            .map((entry) => decodeAdminPruneWork({ ...entry, status: EntityStatus.RESERVED }))
            .toSorted((left, right) => left.category.localeCompare(right.category));
        expect(pages.map((page) => ({ category: page.category, appData: page.appData }))).toEqual([
            {
                category: 'app-data',
                appData: { namespace: 'tenant-a', storeName: 'cache' }
            },
            { category: 'runtime-state', appData: null }
        ]);
    });

    it('bounds downstream identities for a maximum request ID and long scoped target', async () => {
        const harness = new AdminInboxHarness({ waitForResult: false });
        const requestId = 'r'.repeat(128);
        const pending = harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession: createAdminSession(`admin-${'a'.repeat(96)}`, 'admin-session'),
            requestId,
            request: {
                categories: ['app-data'],
                appData: {
                    namespace: `namespace-${'n'.repeat(96)}`,
                    storeName: `store-${'s'.repeat(96)}`
                },
                dryRun: false
            }
        });

        await waitForQueueEntry(harness.queue);
        await dequeueInitialCommand(harness);
        await pending;

        const command = (await listCommands(harness.queue, requestId))[0];
        if (command === undefined) {
            throw new Error('Maximum-length prune command was not persisted');
        }
        expect(command.jobId.length).toBeLessThanOrEqual(128);
        expect(toAdminPruneAggregateKey(command.jobId).resourceId.length).toBeLessThanOrEqual(128);
        for (const entry of harness.database.outboxEntries.values()) {
            expect(entry.key.resourceId.length).toBeLessThanOrEqual(128);
            expect(entry.key.contextId.length).toBeLessThanOrEqual(128);
        }
    });

    it('runs dry-run reads and one commit without post-commit wake', async () => {
        const harness = new AdminInboxHarness();

        await completePrune(harness, createAdminSession('admin', 'admin-session'), {
            requestId: 'dry-run-phase-order',
            categories: ['runtime-state'],
            dryRun: true
        });

        expect(harness.events.filter((event) => event !== 'queue-wake')).toEqual([
            'semantic-identity-completed',
            'phase:semantic-identity',
            'now-callback',
            'retry-expiry-callback',
            'now-callback',
            'now-callback',
            'count:runtime-state',
            'current-authority',
            'now-callback',
            'phase:read',
            'phase:compute',
            'phase:validate',
            'transaction',
            'result-write',
            'commit-return',
            'now-callback'
        ]);
        expect(harness.events.filter((event) => event === 'queue-wake')).toHaveLength(1);
        expect(harness.database.outboxEntries.size).toBe(0);
    });

    it('commits aggregate and page work before waking downstream work', async () => {
        const harness = new AdminInboxHarness();

        await completePrune(harness, createAdminSession('admin', 'admin-session'), {
            requestId: 'durable-phase-order',
            categories: ['runtime-state', 'resource-inbox-results'],
            dryRun: false
        });

        expect(harness.events.filter((event) => event !== 'queue-wake')).toEqual([
            'semantic-identity-completed',
            'phase:semantic-identity',
            'now-callback',
            'retry-expiry-callback',
            'now-callback',
            'now-callback',
            'count:runtime-state',
            'count:resource-inbox-results',
            'current-authority',
            'now-callback',
            'phase:read',
            'phase:compute',
            'phase:validate',
            'transaction',
            'page-write',
            'page-write',
            'aggregate-write',
            'result-write',
            'commit-return',
            'now-callback'
        ]);
        expect(harness.events.filter((event) => event === 'queue-wake')).toHaveLength(2);
        expect(harness.events.lastIndexOf('queue-wake')).toBeGreaterThan(
            harness.events.indexOf('commit-return')
        );
        expect(harness.database.outboxEntries.size).toBe(2);
    });

    it('rolls back an outbox collision without loading a winner or waking', async () => {
        const harness = new AdminInboxHarness({ failOutboxWrite: true, waitForResult: false });

        await expect(
            harness.service.pruneExpired({
                traceId: 'trace-test-fixture',
                adminSession: createAdminSession('admin', 'admin-session'),
                requestId: 'initial-outbox-collision',
                request: {
                    categories: ['runtime-state'],
                    dryRun: false
                }
            })
        ).resolves.toMatchObject({ left: { code: 'app-inbox-unavailable' } });
        await waitForQueueEntry(harness.queue);
        await dequeueInitialCommand(harness);

        expect(harness.database.outboxEntries.size).toBe(0);
        expect(harness.outboxWinnerLookups()).toBe(0);
        expect(harness.durableResultQueryLookups()).toBe(0);
        expect(harness.durableResultPortLookups()).toBe(0);
        expect(harness.readWorkCounts().wake).toBe(1);
    });

    it('restarts read and write after an optimistic transaction conflict', async () => {
        const harness = new AdminInboxHarness({ conflictFirstTransaction: true });

        await completePruneAttempts({
            harness,
            adminSession: createAdminSession('admin', 'admin-session'),
            request: {
                requestId: 'retry-full-phase-sequence',
                categories: ['runtime-state'],
                dryRun: true
            },
            dequeueAttempts: 2
        });

        expect(harness.readWorkCounts()).toMatchObject({
            authority: 2,
            count: 2,
            transaction: 2,
            wake: 1
        });
        expect(harness.events.filter((event) => event !== 'queue-wake')).toEqual([
            'semantic-identity-completed',
            'phase:semantic-identity',
            'now-callback',
            'retry-expiry-callback',
            'now-callback',
            'now-callback',
            'count:runtime-state',
            'current-authority',
            'now-callback',
            'phase:read',
            'phase:compute',
            'phase:validate',
            'transaction',
            'now-callback',
            'now-callback',
            'now-callback',
            'count:runtime-state',
            'current-authority',
            'now-callback',
            'phase:read',
            'phase:compute',
            'phase:validate',
            'transaction',
            'result-write',
            'commit-return',
            'now-callback'
        ]);
    });

    it.each<AdminPruneUnavailableCase>([
        {
            name: 'current authority denial',
            options: { allowCurrentAuthority: false },
            request: { requestId: 'denied-prune', categories: ['runtime-state'], dryRun: true },
            expectedCode: 'admin-prune-authority-denied'
        },
        {
            name: 'expired command',
            options: { retryExpiryOffsetMs: 1 },
            request: { requestId: 'expired-prune', categories: ['runtime-state'], dryRun: true },
            expectedCode: 'admin-prune-authority-denied'
        }
    ])(
        'classifies $name without durable mutation work',
        async ({ options, request, expectedCode }) => {
            const harness = new AdminInboxHarness(options);

            const pending = harness.service.pruneExpired({
                traceId: 'trace-test-fixture',
                adminSession: createAdminSession('admin', 'admin-session'),
                ...toPruneInput(request)
            });
            await waitForQueueEntry(harness.queue);
            if (options.retryExpiryOffsetMs !== undefined) {
                harness.advanceTime(2);
            }
            await dequeueInitialCommand(harness);
            const result = await pending;

            expect(result.left).toMatchObject({ code: expectedCode });
            expect(harness.database.outboxEntries.size).toBe(0);
            expect(harness.readWorkCounts().wake).toBe(1);
        }
    );

    it('replays the exact durable current-authority failure without mutation work', async () => {
        const harness = new AdminInboxHarness({ allowCurrentAuthority: false });
        const request = {
            requestId: 'denied-prune-replay',
            categories: ['runtime-state'] as const,
            dryRun: true
        };
        const first = await completePrune(
            harness,
            createAdminSession('admin', 'first-session'),
            request
        );
        const beforeReplay = harness.readWorkCounts();

        const replay = await harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession: createAdminSession('admin', 'renewed-session'),
            ...toPruneInput(request)
        });

        expect(replay).toEqual(first);
        expect(replay.left).toMatchObject({
            type: 'app-inbox-failure',
            code: 'admin-prune-authority-denied',
            status: 403
        });
        expect(harness.readWorkCounts()).toEqual(beforeReplay);
    });

    it.each<MalformedAdminPruneResultCase>([
        {
            name: 'an extra top-level field',
            createResult: (result) => ({ ...result, unexpected: true })
        },
        {
            name: 'an empty durable identity',
            createResult: (result) => ({ ...result, jobId: '' })
        },
        {
            name: 'duplicate categories',
            createResult: (result) => ({ ...result, results: [requireFirstCategoryResult(result), requireFirstCategoryResult(result)] })
        },
        {
            name: 'more deleted rows than expired rows',
            createResult: (result) => ({
                ...result,
                changed: true,
                results: [{ ...requireFirstCategoryResult(result), deletedRows: requireFirstCategoryResult(result).expiredRows + 1 }]
            })
        },
        {
            name: 'an inconsistent changed flag',
            createResult: (result) => ({ ...result, changed: true })
        },
        {
            name: 'an inconsistent dry-run flag',
            createResult: (result) => ({
                ...result,
                results: result.results.map((categoryResult) => ({ ...categoryResult, dryRun: false }))
            })
        },
        {
            name: 'dry-run deletions',
            createResult: (result) => ({
                ...result,
                changed: true,
                results: [{ ...requireFirstCategoryResult(result), expiredRows: 1, deletedRows: 1 }]
            })
        },
        {
            name: 'another command job identity',
            createResult: (result) => ({ ...result, jobId: 'another-admin-prune-job' })
        },
        {
            name: 'another command generation time',
            createResult: (result) => ({
                ...result,
                generatedAtEpochMs: result.generatedAtEpochMs + 1
            })
        },
        {
            name: 'another command category',
            createResult: (result) => ({
                ...result,
                results: [{ ...requireFirstCategoryResult(result), category: 'resource-inbox' }]
            })
        },
        {
            name: 'another command execution status',
            createResult: (result) => ({
                ...result,
                status: 'queued',
                results: result.results.map((categoryResult) => ({ ...categoryResult, dryRun: false }))
            })
        },
        {
            name: 'no category results',
            createResult: (result) => ({ ...result, results: [] })
        }
    ])('rejects durable replay containing $name', async ({ createResult }) => {
        const harness = new AdminInboxHarness();
        const request = {
            requestId: 'malformed-durable-replay',
            categories: ['runtime-state'] as const,
            dryRun: true
        };
        const first = await completePrune(
            harness,
            createAdminSession('admin', 'admin-session'),
            request
        );
        if (first.right === undefined) {
            throw new Error('Expected successful admin prune result');
        }
        const key = (await harness.queue.getAllKeys()).find(
            (candidate) => candidate.resourceId === request.requestId
        );
        if (key === undefined) {
            throw new Error('Expected durable admin prune key');
        }
        const stored = await harness.results.findByKey(key);
        if (stored === undefined) {
            throw new Error('Expected durable admin prune result');
        }
        await harness.results.replace({
            ...stored,
            resource: JSON.stringify(createResult(first.right))
        });
        const beforeReplay = harness.readWorkCounts();

        const replay = await harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession: createAdminSession('admin', 'renewed-session'),
            ...toPruneInput(request)
        });

        expect(replay.left).toMatchObject({
            type: 'app-inbox-failure',
            code: 'app-inbox-result-corrupt',
            status: 500,
            message: 'Persisted AppInbox result is corrupt'
        });
        expect(harness.readWorkCounts()).toEqual(beforeReplay);
    });

    it('rejects a completed aggregate replay whose identity differs from the stored command', async () => {
        const harness = new AdminInboxHarness({ waitForResult: false });
        const adminSession = createAdminSession('admin', 'admin-session');
        const request = {
            requestId: 'mismatched-completed-aggregate',
            categories: ['runtime-state'] as const,
            dryRun: false
        };
        const first = await completePrune(harness, adminSession, request);
        expect(first.left).toMatchObject({ code: 'app-inbox-unavailable' });

        const command = await readOnlyCommand(harness.queue, request.requestId);
        const aggregateKey = toAdminPruneAggregateKey(command.jobId);
        const storedAggregate = await harness.results.findByKey(aggregateKey);
        if (storedAggregate === undefined) {
            throw new Error('Expected pending admin prune aggregate');
        }
        const aggregate = decodeAdminPruneAggregate(JSON.parse(storedAggregate.resource));
        await harness.results.replace({
            ...storedAggregate,
            status: EntityStatus.COMPLETED,
            resource: JSON.stringify({
                ...aggregate,
                revision: 1,
                jobId: 'another-completed-admin-prune-job',
                status: 'completed',
                completedCategories: ['runtime-state']
            })
        });

        await expect(harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession: createAdminSession('admin', 'renewed-session'),
            ...toPruneInput(request)
        })).rejects.toThrow('Admin prune aggregate differs from command');
    });

    it('accepts a completed aggregate whose page retries renewed its expiry', async () => {
        const harness = new AdminInboxHarness({ waitForResult: false });
        const adminSession = createAdminSession('admin', 'admin-session');
        const request = {
            requestId: 'renewed-completed-aggregate-expiry',
            categories: ['runtime-state'] as const,
            dryRun: false
        };
        const first = await completePrune(harness, adminSession, request);
        expect(first.left).toMatchObject({ code: 'app-inbox-unavailable' });

        const command = await readOnlyCommand(harness.queue, request.requestId);
        const aggregateKey = toAdminPruneAggregateKey(command.jobId);
        const storedAggregate = await harness.results.findByKey(aggregateKey);
        if (storedAggregate === undefined) {
            throw new Error('Expected pending admin prune aggregate');
        }
        const aggregate = decodeAdminPruneAggregate(JSON.parse(storedAggregate.resource));
        await harness.results.replace({
            ...storedAggregate,
            status: EntityStatus.COMPLETED,
            resource: JSON.stringify({
                ...aggregate,
                revision: 1,
                expireAtEpochMs: command.expireAtEpochMs + 60_000,
                status: 'completed',
                completedCategories: ['runtime-state']
            })
        });

        await expect(harness.service.pruneExpired({
            traceId: 'trace-test-fixture',
            adminSession: createAdminSession('admin', 'renewed-session'),
            ...toPruneInput(request)
        })).resolves.toMatchObject({
            right: {
                status: 'completed',
                jobId: command.jobId,
                results: [{ category: 'runtime-state', dryRun: false }]
            }
        });
    });

    it('returns the existing unavailable failure when the initial result wait exhausts', async () => {
        const harness = new AdminInboxHarness({ waitForResult: false });

        await expect(
            harness.service.pruneExpired({
                traceId: 'trace-test-fixture',
                adminSession: createAdminSession('admin', 'admin-session'),
                requestId: 'wait-exhaustion',
                request: { categories: ['runtime-state'], dryRun: true }
            })
        ).resolves.toMatchObject({ left: { code: 'app-inbox-unavailable' } });

        expect(harness.readWorkCounts()).toMatchObject({
            authority: 0,
            count: 0,
            transaction: 0
        });
    });
});

async function rejectsChangedAdminPruneRequest({
    session,
    request
}: AdminPruneConflictCase): Promise<void> {
    const harness = new AdminInboxHarness();
    await completePrune(harness, createAdminSession('admin', 'admin-session'), {
        requestId: 'same-client-conflict',
        categories: ['runtime-state'],
        dryRun: true
    });
    const beforeConflict = harness.readWorkCounts();
    const conflict = harness.service.pruneExpired({
        traceId: 'trace-test-fixture',
        adminSession: session,
        ...toPruneInput(request)
    });
    await expect(conflict).rejects.toBeInstanceOf(AppInboxIdempotencyConflictError);
    await expect(conflict).rejects.toMatchObject({
        code: 'app-inbox-idempotency-conflict',
        status: 409
    });

    expect(harness.readWorkCounts()).toEqual(beforeConflict);
    expect(harness.identityInputs()).toHaveLength(2);
    const semanticHashes = readSemanticHashes(harness.timingEvents);
    expect(semanticHashes).toHaveLength(2);
    expect(semanticHashes[0]).toMatch(/^sha256:/u);
    expect(semanticHashes[1]).not.toBe(semanticHashes[0]);
}

function defaultAdminPruneCategories(): readonly AdminPruneExpiredCategory[] {
    return ADMIN_PRUNE_EXPIRED_CATEGORIES.filter(isNotAppDataCategory);
}

function toPruneInput(fixture: AdminPruneRequestFixture): AdminPruneInput {
    const { requestId, ...request } = fixture;
    return { requestId, request };
}

function isNotAppDataCategory(category: AdminPruneExpiredCategory): boolean {
    return category !== 'app-data';
}

function readAdminPruneResultCategories(
    result: AdminPruneEnqueueResult | undefined
): readonly AdminPruneExpiredCategory[] {
    return result?.results.map((categoryResult) => categoryResult.category) ?? [];
}

function requireFirstCategoryResult(result: AdminPruneEnqueueResult): AdminPruneEnqueueResult['results'][number] {
    const first = result.results[0];
    if (first === undefined) {
        throw new Error('Expected seeded admin prune category result');
    }
    return first;
}

interface AdminInboxLookupRecorder {
    recordOutboxWinnerLookup(): void;
    recordDurableResultLookup(): void;
}

namespace AdminInboxHarness {
    export interface WorkCounts {
        readonly now: number;
        readonly expiry: number;
        readonly authority: number;
        readonly count: number;
        readonly transaction: number;
        readonly wake: number;
    }

    export interface Options {
        readonly allowCurrentAuthority?: boolean;
        readonly conflictFirstTransaction?: boolean;
        readonly failOutboxWrite?: boolean;
        readonly retryExpiryOffsetMs?: number;
        readonly waitForResult?: boolean;
    }
}

class AdminInboxHarness {
    readonly events: string[] = [];
    readonly timingEvents: RallarTimingEvent[] = [];
    readonly queue = new TestResourceInbox();
    readonly reader = new InboxQueueReader(this.queue, { newLaneConcurrency: 1 });
    readonly results = new TestResourceInboxResults(() => Temporal.Instant.fromEpochMilliseconds(this.currentTimeEpochMs));
    readonly database: AppInboxTestDatabase;
    readonly service: AppAdminInboxService;
    private currentTimeEpochMs = INITIAL_TIME_EPOCH_MS;
    private transactions = 0;
    private collisionWinnerLookups = 0;
    private resultPortLookups = 0;
    private resultQueryLookups = 0;
    private nowReads = 0;
    private authorityReads = 0;
    private expiredCounts = 0;
    private wakeRequests = 0;
    private readonly retryExpiryInputValues: number[] = [];
    private readonly idempotencyIdentityInputs: AdminPruneIdempotencyIdentityInput[] = [];
    private readonly options: AdminInboxHarness.Options;

    constructor(options: AdminInboxHarness.Options = {}) {
        this.options = options;
        const resultRepository = {
            replace: (entry: ResourceEntry) => this.results.replace(entry),
            findByKey: async (key: ResourceEntry['key']) => {
                this.resultPortLookups += 1;
                return await this.results.findByKey(key);
            }
        };
        this.database = createAppInboxTestDatabase(this.queue, resultRepository, {
            shouldFailOutboxWrite: options.failOutboxWrite ? () => true : undefined,
            withTransaction: async (write) => {
                this.transactions += 1;
                this.events.push('transaction');
                if (options.conflictFirstTransaction && this.transactions === 1) {
                    throw Object.assign(new Error('optimistic write conflict'), {
                        code: 'runtime-state-write-conflict',
                        status: 503
                    });
                }
                return await write();
            },
            onStage: (stage) => {
                if (stage === 'transaction-commit-return') {
                    this.events.push('commit-return');
                }
            }
        });
        this.service = this.createService(resultRepository);
    }

    createQueueEngine(): InboxOutboxEngine {
        const engine = new InboxOutboxEngine();
        registerApplicationQueueReaderTasks({
            engine,
            nowEpochMs: Date.now,
            inboxQueueReader: this.reader,
            outboxQueueReader: new OutboxQueueReader(this.queue),
            appInboxResilience: createResilience(),
            appOutboxResilience: createResilience()
        });
        return engine;
    }

    private createService(resultRepository: AppInboxResultRepository): AppAdminInboxService {
        const database = createObservedDatabase(this.database, this.events, {
            recordOutboxWinnerLookup: () => {
                this.collisionWinnerLookups += 1;
            },
            recordDurableResultLookup: () => {
                this.resultQueryLookups += 1;
            }
        });
        return new AppAdminInboxService({
            inboxQueueReader: this.reader,
            resourceInboxRepository: this.queue,
            resourceInboxResultsRepository: resultRepository,
            database,
            pruner: { countExpired: async (category) => this.countExpired(category) },
            readAuthority: async () => this.readAuthority(),
            wakeQueueEngine: () => this.wakeQueueEngine(),
            computeRetryExpiryAtEpochMs: (captured) => this.computeRetryExpiry(captured),
            createAdminPruneIdempotencyIdentity: (input) => this.createIdentity(input)
        }, {
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            serviceId: 'admin-inbox-test-server',
            pageSize: 25,
            timing: (event) => recordAdminPrunePhase(this.events, this.timingEvents, event),
            appInbox: {
                nowEpochMs: () => this.readClock(),
                waitMaxElapsedMsecs: this.options.waitForResult === false ? 0 : 1_000,
                waitRetryIntervalMsecs: 0,
                waitMaxRetryIntervalMsecs: 0,
                waitJitterRatio: 0
            }
        });
    }

    private readClock(): number {
        this.nowReads += 1;
        this.events.push('now-callback');
        return this.currentTimeEpochMs;
    }

    private computeRetryExpiry(capturedAtEpochMs: number): number {
        this.retryExpiryInputValues.push(capturedAtEpochMs);
        this.events.push('retry-expiry-callback');
        return capturedAtEpochMs + (this.options.retryExpiryOffsetMs ?? RETRY_EXPIRY_OFFSET_MS);
    }

    private createIdentity(input: AdminPruneIdempotencyIdentityInput): AdminPruneIdempotencyIdentity {
        this.idempotencyIdentityInputs.push(input);
        const identity = createAdminPruneIdempotencyIdentity(input);
        this.events.push('semantic-identity-completed');
        return identity;
    }

    private readAuthority(): AdminPruneAuthority {
        this.authorityReads += 1;
        this.events.push('current-authority');
        return {
            allowed: this.options.allowCurrentAuthority ?? true,
            code: this.options.allowCurrentAuthority === false ? 'admin-prune-authority-denied' : 'allowed'
        };
    }

    private countExpired(category: AdminPruneExpiredCategory): number {
        this.expiredCounts += 1;
        this.events.push(`count:${category}`);
        return category.length;
    }

    private wakeQueueEngine(): void {
        this.wakeRequests += 1;
        this.events.push('queue-wake');
    }

    advanceTime(milliseconds: number): void {
        this.currentTimeEpochMs += milliseconds;
    }
    durableResultPortLookups(): number {
        return this.resultPortLookups;
    }
    durableResultQueryLookups(): number {
        return this.resultQueryLookups;
    }
    outboxWinnerLookups(): number {
        return this.collisionWinnerLookups;
    }
    identityInputs(): readonly AdminPruneIdempotencyIdentityInput[] {
        return this.idempotencyIdentityInputs;
    }
    retryExpiryInputs(): readonly number[] {
        return this.retryExpiryInputValues;
    }
    transactionCount(): number {
        return this.transactions;
    }

    readWorkCounts(): AdminInboxHarness.WorkCounts {
        return {
            now: this.nowReads,
            expiry: this.retryExpiryInputValues.length,
            authority: this.authorityReads,
            count: this.expiredCounts,
            transaction: this.transactions,
            wake: this.wakeRequests
        };
    }
}

function createObservedDatabase(
    database: AppInboxTestDatabase,
    events: string[],
    lookupRecorder: AdminInboxLookupRecorder
): PSqlSql {
    function observed(values: readonly PSqlParameter[]): object;
    function observed<Result>(strings: TemplateStringsArray, ...values: readonly PSqlParameter[]): Promise<Result>;
    function observed<Result>(
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[],
        ...values: readonly PSqlParameter[]
    ): object | Promise<Result> {
        return 'raw' in stringsOrValues ? database<Result>(stringsOrValues, ...values) : database(stringsOrValues);
    }
    return Object.assign(observed, {
        begin: async <T>(write: (transaction: PSqlSql) => Promise<T>): Promise<T> =>
            await database.begin(async (transaction) => await write(createObservedTransaction(transaction, events, lookupRecorder)))
    });
}

function createObservedTransaction(
    transaction: PSqlSql,
    events: string[],
    lookupRecorder: AdminInboxLookupRecorder
): PSqlSql {
    function observed(values: readonly PSqlParameter[]): object;
    function observed<Result>(strings: TemplateStringsArray, ...values: readonly PSqlParameter[]): Promise<Result>;
    function observed<Result>(
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[],
        ...values: readonly PSqlParameter[]
    ): object | Promise<Result> {
        if (!('raw' in stringsOrValues)) {
            return transaction(stringsOrValues);
        }
        const strings = stringsOrValues;
        const query = strings.join(' ').replace(/\s+/gu, ' ').trim().toLowerCase();
        if (query.includes('from resource_inbox') && query.includes('limit 1')) {
            lookupRecorder.recordOutboxWinnerLookup();
        }
        if (query.includes('from resource_inbox_results') && query.includes('limit 1')) {
            lookupRecorder.recordDurableResultLookup();
        }
        if (query.includes('insert into resource_inbox_results')) {
            events.push(values[1] === ADMIN_PRUNE_AGGREGATE_TOPIC ? 'aggregate-write' : 'result-write');
        }
        else if (query.includes('insert into resource_inbox')) {
            events.push('page-write');
        }
        return transaction<Result>(strings, ...values);
    }
    return Object.assign(observed, { begin: transaction.begin });
}

function recordAdminPrunePhase(
    events: string[],
    timingEvents: RallarTimingEvent[],
    event: RallarTimingEvent
): void {
    if (event.component !== 'admin-prune-inbox') {
        return;
    }
    timingEvents.push(event);
    events.push(`phase:${event.operation}`);
}

function readSemanticHashes(timingEvents: readonly RallarTimingEvent[]): readonly string[] {
    return timingEvents
        .filter((event) => event.operation === 'semantic-identity')
        .map((event) => event.details?.semanticHash)
        .filter((semanticHash): semanticHash is string => typeof semanticHash === 'string');
}

function createAdminSession(clientId: string, sessionId: string): AuthSession {
    return {
        clientId,
        username: clientId,
        sessionId,
        accessToken: 'test-only-token',
        expiresAtEpochMs: INITIAL_TIME_EPOCH_MS + 3_600_000
    };
}

async function completePrune(
    harness: AdminInboxHarness,
    adminSession: AuthSession,
    request: AdminPruneRequestFixture
): Promise<Either<AppInboxFailure, AdminPruneEnqueueResult>> {
    return await completePruneAttempts({ harness, adminSession, request, dequeueAttempts: 1 });
}

interface CompletePruneAttemptsInput {
    readonly harness: AdminInboxHarness;
    readonly adminSession: AuthSession;
    readonly request: AdminPruneRequestFixture;
    readonly dequeueAttempts: number;
}

async function completePruneAttempts({
    harness,
    adminSession,
    request,
    dequeueAttempts
}: CompletePruneAttemptsInput): Promise<Either<AppInboxFailure, AdminPruneEnqueueResult>> {
    const pending = harness.service.pruneExpired({ traceId: 'trace-test-fixture', adminSession, ...toPruneInput(request) });
    for (let attempt = 0; attempt < dequeueAttempts; attempt += 1) {
        if (attempt === 0) {
            await waitForQueueEntry(harness.queue);
        }
        else {
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
        await dequeueInitialCommand(harness);
    }
    return await pending;
}

async function dequeueInitialCommand(harness: AdminInboxHarness): Promise<void> {
    await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
}

async function readOnlyCommand(
    queue: TestResourceInbox,
    requestId?: string,
    clientId?: string
): Promise<AdminPruneCommand> {
    const commands = await listCommands(queue, requestId, clientId);
    const command = commands[0];
    if (!command) {
        throw new Error('Expected one admin prune command');
    }
    return command;
}

async function listCommands(
    queue: TestResourceInbox,
    requestId?: string,
    clientId?: string
): Promise<readonly AdminPruneCommand[]> {
    const entries = await Promise.all((await queue.getAllKeys()).map((key) => queue.getItem(key)));
    return entries
        .filter((entry): entry is ResourceEntry => entry !== undefined)
        .map((entry) => {
            const message = decodePersistedALMessage(entry.resource);
            const enqueue = decodeAppInboxEnqueue(JSON.parse(message.payload.resource));
            return { entry, command: decodeAdminPruneCommand(enqueue.data) };
        })
        .filter(({ entry }) => requestId === undefined || entry.key.resourceId === requestId)
        .filter(({ command }) => clientId === undefined || command.requestedBy === clientId)
        .map(({ command }) => command);
}
