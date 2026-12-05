import {
    describe,
    expect,
    it
} from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { ClientStateService } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import { toConnectClientSessionMutationInput } from '@shared-server/rallar-system/client-state/mutation/command-input/to-connect-client-session-mutation-input.ts';
import { toUpsertClientPrincipalMutationInput } from '@shared-server/rallar-system/client-state/mutation/command-input/to-upsert-client-principal-mutation-input.ts';
import { decodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALOutboundOrderingMessageKey } from '@shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { TestResourceInbox, TestResourceInboxResults } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createAppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    createAutoAuthorizingClientStateService,
    createResilience,
    issuedSession,
    readEntries,
    writeAuthenticatedClientMutation
} from './app-client-inbox-mutation-test-harness.ts';
import { createRollbackHarness, writeRollbackMutation } from './client-mutation-rollback-test-harness.ts';
import { TEST_WS_OUTBOUND_ADMISSION_NAMESPACE } from './client-state-test-runtime.ts';
import { LIVE_WS_CONNECTION_HOLDER_LEASES } from './connection-holder/test-support/test-ws-connection-holder.ts';
import { createClientMutationTransactionBoundaryFixture } from './create-client-mutation-transaction-boundary-fixture.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from './test-disconnected-session-retention.ts';

const SCOPE = { applicationId: 'ar-eye-hunter', workspaceId: 'default' } as const;

describe('client mutation transaction and outbox', () => {
    it('serializes durable completion before the transaction and observes after commit', async () => {
        const harness = await createClientMutationTransactionBoundaryFixture();

        const result = await harness.handler.writeQueuedCommand(
            harness.context,
            toUpsertClientPrincipalMutationInput({
                scope: SCOPE,
                principalId: 'alice',
                request: {
                    username: 'alice',
                    actorPrincipalId: 'alice',
                    actorSessionId: 'alice-session',
                    requestId: 'client-transaction-result'
                },
                defaultCommandId: 'client-transaction-result'
            })
        );

        const persisted = await harness.results.findByKey(harness.context.entry.key);
        expect(persisted?.status).toBe(EntityStatus.COMPLETED);
        expect(persisted?.resource).toBe(JSON.stringify({ status: 'ok', result: result.result }));
        expect(result.result.snapshot.principal).toMatchObject({ principalId: 'alice', username: 'alice', snapshotVersion: 1 });
        if (!persisted) {
            throw new Error('Expected the committed AppInbox result');
        }
        const persistedResult = decodeJsonWireValue(JSON.parse(persisted.resource), 'Committed AppInbox result');
        if (persistedResult === null || typeof persistedResult !== 'object' || Array.isArray(persistedResult)) {
            throw new TypeError('Expected committed AppInbox result to be an object');
        }
        expect(Object.keys(persistedResult)).toEqual([
            'status',
            'result'
        ]);
        expect(harness.actions).toEqual(['completion', 'write', 'commit', 'observe']);
        expect(harness.observedSnapshots).toHaveLength(1);
        expect(harness.observedSnapshots[0]).toEqual(harness.computedSnapshots[0]);
        expect(result.result?.snapshot).toEqual(harness.computedSnapshots[0]);
    });

    it('writes the principal event\'s track index beside its outbox row in the mutation\'s transaction, and nothing on a rolled-back attempt', async () => {
        const harness = await createClientMutationTransactionBoundaryFixture({ operation: 'connectSession' });

        // A connect publishes its own session's unordered snapshot page beside the ordered event.
        const now = Date.now();
        const result = await harness.handler.writeQueuedCommand(
            harness.context,
            toConnectClientSessionMutationInput({
                operation: 'connectSession',
                scope: SCOPE,
                principalId: 'alice',
                clientInstanceId: 'browser',
                sessionId: 'alice-session',
                request: {
                    generationId: 'generation',
                    actorPrincipalId: 'alice',
                    actorSessionId: 'alice-session',
                    connectedAtEpochMs: now,
                    lastHeartbeatAtEpochMs: now,
                    expiresAtEpochMs: now + 60_000,
                    requestId: 'client-track-index'
                },
                defaultCommandId: 'client-track-index',
                identityDefaults: { platform: 'web', principalUsername: 'alice' }
            })
        );

        const event = result.result.event;
        if (event === null) {
            throw new Error('Expected the applied principal event');
        }
        const published = [...harness.outboxEntries.values()].map((entry) => decodePersistedALMessage(entry.resource));
        const eventMessage = published.find((message) => message.ordering !== undefined);
        if (eventMessage === undefined) {
            throw new Error('Expected the ordered principal event row');
        }
        const key = eventMessage.route;
        const indexKey = toALOutboundOrderingMessageKey(
            TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
            `${key.contextId}:${harness.serviceId}:0`,
            event.snapshotVersion
        );
        expect((await harness.runtimeRepository.findEntry(TEST_WS_OUTBOUND_ADMISSION_NAMESPACE, indexKey))?.value)
            .toBe(JSON.stringify(eventMessage.id.msgId));
        // A snapshot page names no ordering, so the event's row is the only one the mutation indexed.
        expect(published.filter((message) => message.ordering === undefined).length).toBeGreaterThan(0);
        expect((await harness.runtimeRepository.findAllEntries(TEST_WS_OUTBOUND_ADMISSION_NAMESPACE)).map(({ key }) => key))
            .toEqual([indexKey]);

        const rollback = await createRollbackHarness();
        await writeRollbackMutation(rollback);
        expect(rollback.rollbackAssertions()).toBe(1);
        expect(await rollback.runtimeRepository.findAllEntries(TEST_WS_OUTBOUND_ADMISSION_NAMESPACE)).toEqual([]);
    });

    it('does not observe a snapshot when transaction finalization rejects', async () => {
        const harness = await createClientMutationTransactionBoundaryFixture({ failTransaction: true });

        await expect(
            harness.handler.writeQueuedCommand(
                harness.context,
                toUpsertClientPrincipalMutationInput({
                    scope: SCOPE,
                    principalId: 'alice',
                    request: {
                        username: 'alice',
                        actorPrincipalId: 'alice',
                        actorSessionId: 'alice-session',
                        requestId: 'client-transaction-failure'
                    },
                    defaultCommandId: 'client-transaction-failure'
                })
            )
        ).rejects.toThrow('injected transaction failure');

        expect(harness.actions).toEqual(['completion']);
        expect(harness.observedSnapshots).toEqual([]);
        expect(await harness.results.findByKey(harness.context.entry.key)).toBeUndefined();
    });
});

describe('client mutation AppInbox retry and rollback', () => {
    it('restarts client phases from read after an AppInbox CAS conflict', async () => {
        const harness = createRetryHarness();

        const resultPromise = writeAuthenticatedClientMutation(
            harness.service,
            {
                type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
                resourceId: 'retry-client-alice',
                contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:alice`,
                senderId: 'alice',
                data: {
                    scope: SCOPE,
                    principalId: 'alice',
                    request: {
                        username: 'alice',
                        displayName: 'recomputed-successor',
                        actorPrincipalId: 'alice',
                        requestId: 'retry-client-alice'
                    }
                }
            },
            issuedSession('alice', 'alice-test-session')
        );

        await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
        await new Promise((resolve) => setTimeout(resolve, 2));
        await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
        const accepted = await resultPromise;
        expect(accepted.right?.result.snapshot.principal.displayName).toBe('recomputed-successor');

        expect(harness.state.phases).toEqual([
            'read',
            'compute',
            'validate',
            'write-conflict',
            'read',
            'compute',
            'validate',
            'write-accepted'
        ]);
        const [entry] = await readEntries(harness.queue);
        expect(entry.dequeueAudit.attempts).toBe(2);
    });

    it('rolls back every client mutation surface when final WS outbox insertion fails', async () => {
        const harness = await createRollbackHarness();
        const result = await writeRollbackMutation(harness);

        expect(result.left).toMatchObject({
            code: 'resource-inbox-invariant-corruption',
            status: 500
        });
        expect(harness.rollbackAssertions()).toBe(1);
        expect((await harness.queue.getItem(harness.key))?.status).toBe(EntityStatus.FAILED);
        expect(await harness.results.findByKey(harness.key)).toMatchObject({
            status: EntityStatus.FAILED
        });
    });
});

interface RetryHarnessState {
    readonly phases: string[];
    writeAttempt: number;
}

interface RetryHarness {
    readonly queue: TestResourceInbox;
    readonly reader: InboxQueueReader;
    readonly state: RetryHarnessState;
    readonly service: AppClientInboxService;
}

function createRetryHarness(): RetryHarness {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const state: RetryHarnessState = {
        phases: [],
        writeAttempt: 0
    };
    const runtimeRepository = new FakeRuntimeStateRepository();
    const database = createAppInboxTestDatabase(queue, results, { runtimeRepository });
    const durable = createAutoAuthorizingClientStateService(runtimeRepository, database);
    return {
        queue,
        reader,
        state,
        service: new AppClientInboxService(
            {
                inboxQueueReader: reader,
                resourceInboxRepository: queue,
                resourceInboxResultsRepository: results,
                database,
                clientStateService: createRetryClientState(state, durable),
                holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES
            },
            {
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                serviceId: 'server-12345678',
                wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
                disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS,
                timing: (event) => {
                    if (
                        event.operation === 'mutation.compute' ||
                        event.operation === 'mutation.validate'
                    ) {
                        state.phases.push(event.operation === 'mutation.compute' ? 'compute' : 'validate');
                    }
                }
            }
        )
    };
}

function createRetryClientState(state: RetryHarnessState, durable: ClientStateService): ClientStateService {
    return {
        ...durable,
        read: async (command) => {
            state.phases.push('read');
            return await durable.read(command);
        },
        write: async (transaction, computed) => {
            state.writeAttempt += 1;
            if (state.writeAttempt === 1) {
                state.phases.push('write-conflict');
                throw new RuntimeStateWriteConflictError();
            }
            state.phases.push('write-accepted');
            return await durable.write(transaction, computed);
        }
    };
}
