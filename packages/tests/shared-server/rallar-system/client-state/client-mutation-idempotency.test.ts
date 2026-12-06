import {
    describe,
    expect,
    it
} from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { ClientPrincipalUpsertAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import { computeClientMutation } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-mutation.ts';
import { ClientMutationIdempotencyConflictError } from '@shared-server/rallar-system/client-state/mutation/result-validation/assert-client-mutation.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { createTestClientStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { TestResourceInbox, TestResourceInboxResults } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createAppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    CLIENT_STATE_TEST_SCOPE,
    createAutoAuthorizingClientStateService,
    requireRightSnapshot,
    requireRightWritten,
    writeAppInbox
} from './app-client-inbox-mutation-test-harness.ts';
import {
    emptyRead,
    entryValue,
    principalCommand,
    readAfterWrite,
    requireWrite
} from './client-mutation-compute-test-fixtures.ts';
import {
    AggregateBarrierRepository,
    createService,
    outboxFor
} from './client-mutation-concurrency-test-runtime.ts';
import { CLIENT_MUTATION_TEST_SCOPE, clientMutationPrincipalRef } from './client-mutation-validation-test-fixtures.ts';
import { CLIENT_MUTATION_SERVICE_SCOPE, toClientPrincipalRef } from './client-state-service-test-fixtures.ts';
import { createClientStateTestDriver } from './client-state-test-runtime.ts';
import { TEST_WS_OUTBOUND_ADMISSION_NAMESPACE } from './client-state-test-runtime.ts';
import { LIVE_WS_CONNECTION_HOLDER_LEASES } from './connection-holder/test-support/test-ws-connection-holder.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from './test-disconnected-session-retention.ts';

describe('client mutation idempotency compute', () => {
    it('replays the exact stored receipt, snapshot, and event', () => {
        const command = principalCommand();
        const applied = requireWrite(computeClientMutation({ command, read: emptyRead(command) }));
        if (!applied.idempotency) {
            throw new Error('Expected idempotency record');
        }
        const replayRead = {
            ...readAfterWrite(command, applied),
            idempotency: entryValue(applied.idempotency, 1)
        };

        expect(computeClientMutation({ command, read: replayRead })).toEqual({
            outcome: 'replay',
            receipt: applied.receipt,
            snapshot: applied.snapshot,
            event: applied.event
        });
    });

    it('returns exact command hashes for conflicting idempotency content', () => {
        const command = principalCommand();
        const applied = requireWrite(computeClientMutation({ command, read: emptyRead(command) }));
        if (!applied.idempotency) {
            throw new Error('Expected idempotency record');
        }
        const conflicting = {
            ...command,
            facts: { ...command.facts, commandHash: `sha256:${'f'.repeat(64)}` }
        };
        const read = {
            ...readAfterWrite(conflicting, applied),
            idempotency: entryValue(applied.idempotency, 1)
        };

        expect(computeClientMutation({ command: conflicting, read })).toEqual({
            outcome: 'idempotency-conflict',
            existingCommandHash: command.facts.commandHash,
            receivedCommandHash: conflicting.facts.commandHash
        });
    });
});

describe('client mutation AppInbox idempotency', () => {
    it('replays stored idempotent mutation results without direct publication', async () => {
        const { reader, service } = createAppInboxIdempotencyHarness();

        const first = await writeAppInbox<ClientPrincipalUpsertAppInboxPayload>(service, reader, {
            type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
            resourceId: 'upsert-client-alice-first',
            contextId: `${CLIENT_STATE_TEST_SCOPE.applicationId}:${CLIENT_STATE_TEST_SCOPE.workspaceId}:alice`,
            senderId: 'alice',
            data: {
                scope: CLIENT_STATE_TEST_SCOPE,
                principalId: 'alice',
                request: {
                    username: 'alice',
                    displayName: 'Alice',
                    actorPrincipalId: 'alice',
                    requestId: 'upsert-client-alice'
                }
            }
        });

        const replay = await writeAppInbox<ClientPrincipalUpsertAppInboxPayload>(service, reader, {
            type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
            resourceId: 'upsert-client-alice-replay',
            contextId: `${CLIENT_STATE_TEST_SCOPE.applicationId}:${CLIENT_STATE_TEST_SCOPE.workspaceId}:alice`,
            senderId: 'alice',
            data: {
                scope: CLIENT_STATE_TEST_SCOPE,
                principalId: 'alice',
                request: {
                    username: 'alice',
                    displayName: 'Alice',
                    actorPrincipalId: 'alice',
                    requestId: 'upsert-client-alice'
                }
            }
        });

        expect(requireRightSnapshot(replay).principal.displayName).toBe('Alice');
        expect(requireRightWritten(replay).event).toEqual(requireRightWritten(first).event);
    });
});

interface AppInboxIdempotencyHarness {
    readonly reader: InboxQueueReader;
    readonly service: AppClientInboxService;
}

function createAppInboxIdempotencyHarness(): AppInboxIdempotencyHarness {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const runtimeRepository = new FakeRuntimeStateRepository();
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    return {
        reader,
        service: new AppClientInboxService(
            {
                inboxQueueReader: reader,
                resourceInboxRepository: queue,
                resourceInboxResultsRepository: results,
                database: database,
                clientStateService: createAutoAuthorizingClientStateService(runtimeRepository, database),
                holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES
            },
            {
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                serviceId: 'server-12345678',
                wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
                disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
            }
        )
    };
}

describe('client mutation service idempotency', () => {
    it('makes a semantic no-op receipt first-writer-wins', async () => {
        const runtimeRepository = new FakeRuntimeStateRepository();
        const service = createClientStateTestDriver({
            runtimeRepository,
            now: () => 1_000,
            serviceId: 'client-service'
        });
        await service.upsertPrincipal(CLIENT_MUTATION_SERVICE_SCOPE, 'alice', {
            username: 'alice',
            displayName: 'Alice',
            requestId: 'seed-alice-no-op'
        });
        await service.upsertPrincipal(CLIENT_MUTATION_SERVICE_SCOPE, 'alice', {
            username: 'alice',
            displayName: 'Alice',
            requestId: 'alice-no-op'
        });

        const stored = await createTestClientStateRepository(
            runtimeRepository
        ).findIdempotentClientMutationReceipt(toClientPrincipalRef('alice'), 'alice-no-op');
        expect(stored?.receipt.outcome).toBe('no-op');
        await expect(
            service.upsertPrincipal(CLIENT_MUTATION_SERVICE_SCOPE, 'alice', {
                username: 'alice',
                displayName: 'Changed',
                requestId: 'alice-no-op'
            })
        ).rejects.toBeInstanceOf(ClientMutationIdempotencyConflictError);
    });

    it('rejects the same requestId with different semantic content', async () => {
        const runtimeRepository = new FakeRuntimeStateRepository();
        const service = createClientStateTestDriver({
            runtimeRepository,
            now: () => 1_000,
            serviceId: 'client-service'
        });
        const principal = toClientPrincipalRef('alice');

        const first = await service.upsertPrincipal(
            CLIENT_MUTATION_SERVICE_SCOPE,
            principal.principalId,
            {
                username: 'alice',
                displayName: 'Alice',
                actorPrincipalId: 'alice',
                requestId: 'upsert-alice'
            }
        );
        await expect(
            service.upsertPrincipal(CLIENT_MUTATION_SERVICE_SCOPE, principal.principalId, {
                username: 'alice',
                displayName: 'Alice with changed payload',
                actorPrincipalId: 'alice',
                requestId: 'upsert-alice'
            })
        ).rejects.toBeInstanceOf(ClientMutationIdempotencyConflictError);
        expect(first.result?.event?.eventType).toBe('principal-created');

        const repository = createTestClientStateRepository(runtimeRepository);
        expect((await repository.readSnapshot(principal))?.principal.displayName).toBe('Alice');
        expect((await repository.listEvents(principal)).map((event) => event.eventType)).toEqual([
            'principal-created'
        ]);
    });
});

describe('client mutation idempotency convergence', () => {
    it(
        'makes equal request races first-writer-wins ' + 'and rejects different semantic content',
        async () => {
            const runtime = new AggregateBarrierRepository();
            const request = {
                username: 'alice',
                displayName: 'Alice',
                metadata: { one: 1, two: 2 },
                requestId: 'same-request'
            } as const;
            runtime.armPrincipalReadBarrier(2);
            const firstAttempt = () => createService(runtime, 1_000).upsertPrincipal(CLIENT_MUTATION_TEST_SCOPE, 'alice', request);
            const secondAttempt = () =>
                createService(runtime, 9_000).upsertPrincipal(CLIENT_MUTATION_TEST_SCOPE, 'alice', {
                    requestId: 'same-request',
                    metadata: { two: 2, one: 1 },
                    displayName: 'Alice',
                    username: 'alice'
                });
            const [firstResult, secondResult] = await Promise.allSettled([
                firstAttempt(),
                secondAttempt()
            ]);
            const rejectedEqual = [firstResult, secondResult].filter((result) => result.status === 'rejected');
            expect(rejectedEqual).toHaveLength(1);
            expect(rejectedEqual[0]).toMatchObject({ reason: expect.any(RuntimeStateWriteConflictError) });
            const first = firstResult.status === 'fulfilled' ? firstResult.value : await firstAttempt();
            const second = secondResult.status === 'fulfilled' ? secondResult.value : await secondAttempt();

            expect(second.result?.event).toEqual(first.result?.event);
            const idempotent = await createTestClientStateRepository(
                runtime
            ).findIdempotentClientMutationReceipt(clientMutationPrincipalRef('alice'), 'same-request');
            expect(idempotent?.commandHash).toMatch(/^sha256:[0-9a-f]{64}$/);
            expect(idempotent?.receipt.commandHash).toBe(idempotent?.commandHash);
            const records = await outboxFor(runtime, ['same-request']);
            // The first writer's event alone: the principal has no live session and no co-member.
            expect(records).toHaveLength(1);
            expect(idempotent?.receipt.outboxIds).toEqual(records.map((record) => record.key.resourceId));

            const conflictRuntime = new AggregateBarrierRepository();
            conflictRuntime.armPrincipalReadBarrier(2);
            const firstConflictAttempt = () =>
                createService(conflictRuntime, 1_000).upsertPrincipal(CLIENT_MUTATION_TEST_SCOPE, 'bob', {
                    username: 'bob',
                    displayName: 'First',
                    requestId: 'different-content'
                });
            const secondConflictAttempt = () =>
                createService(conflictRuntime, 1_001).upsertPrincipal(CLIENT_MUTATION_TEST_SCOPE, 'bob', {
                    username: 'bob',
                    displayName: 'Second',
                    requestId: 'different-content'
                });
            const results = await Promise.allSettled([
                firstConflictAttempt(),
                secondConflictAttempt()
            ]);
            expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
            const rejected = results.find((result) => result.status === 'rejected');
            expect(rejected).toMatchObject({
                reason: expect.any(RuntimeStateWriteConflictError)
            });
            const rejectedIndex = results.findIndex((result) => result.status === 'rejected');
            await expect(rejectedIndex === 0 ? firstConflictAttempt() : secondConflictAttempt())
                .rejects.toBeInstanceOf(ClientMutationIdempotencyConflictError);
            expect(await outboxFor(conflictRuntime, ['different-content'])).toHaveLength(1);
        }
    );
});
