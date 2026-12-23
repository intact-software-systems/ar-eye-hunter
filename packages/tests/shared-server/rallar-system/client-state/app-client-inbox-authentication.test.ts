import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { createClientStateService } from '@shared-server/rallar-system/client-state/client-state-service.ts';
import { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import {
    readAuthenticatedClientMutationIngress,
    toAuthenticatedClientMutationContextId,
    validateIssuedClientMutationIngress
} from '@shared-server/rallar-system/client-state/inbox/authenticated-client-mutation-ingress.ts';
import { toClientMutationIssuedSessionAuthority } from '@shared-server/rallar-system/client-state/mutation/client-mutation-authority.ts';
import { toClientMutationCommand } from '@shared-server/rallar-system/client-state/mutation/client-mutation-command.ts';
import { toUpsertClientPrincipalMutationInput } from '@shared-server/rallar-system/client-state/mutation/command-input/to-upsert-client-principal-mutation-input.ts';
import { computeClientMutation } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-mutation.ts';
import { validateClientMutationAuthorityPolicy } from '@shared-server/rallar-system/client-state/mutation/result-validation/validate-client-mutation-authority-policy.ts';
import { InMemoryClientStateEventStore } from '@shared-server/rallar-system/state-events/in-memory-client-state-event-store.ts';
import { assertClientMutationMatchesRecompute } from '@shared-test/shared-server/assert-client-mutation-matches-recompute.ts';
import { createTestClientStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { TestResourceInbox, TestResourceInboxResults } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import type { AppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { createAppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    CLIENT_STATE_TEST_SCOPE,
    createResilience,
    issuedSession,
    readEntries,
    writeAuthenticatedClientMutation
} from './app-client-inbox-mutation-test-harness.ts';
import { TEST_WS_OUTBOUND_ADMISSION_NAMESPACE } from './client-state-test-runtime.ts';
import { LIVE_WS_CONNECTION_HOLDER_LEASES } from './connection-holder/test-support/test-ws-connection-holder.ts';
import { createClientStateServiceFixture } from './create-client-state-service-fixture.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from './test-disconnected-session-retention.ts';

describe('AppClientInbox authentication', () => {
    it('validates issued authority from an explicit observation time without reading the clock', () => {
        const authority = issuedSession('alice', 'alice-session');
        const ingress = readAuthenticatedClientMutationIngress({
            traceId: 'trace-test-fixture',
            type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
            topicId: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
            resourceId: 'explicit-validation-time',
            contextId: toAuthenticatedClientMutationContextId({
                scope: CLIENT_STATE_TEST_SCOPE,
                principalId: 'alice',
                callerClientId: authority.clientId,
                callerSessionId: authority.sessionId
            }),
            senderId: authority.clientId,
            data: {
                scope: CLIENT_STATE_TEST_SCOPE,
                principalId: 'alice',
                request: {
                    requestId: 'explicit-validation-time',
                    actorPrincipalId: authority.clientId,
                    actorSessionId: authority.sessionId
                }
            }
        });
        const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => {
            throw new Error('validation read the clock');
        });

        try {
            expect(
                validateIssuedClientMutationIngress(
                    authority,
                    ingress,
                    authority.issuedAtEpochMs + 1
                )
            ).toEqual([]);
        }
        finally {
            dateNow.mockRestore();
        }
    });

    it('returns every independent issued-authority ingress issue without throwing', () => {
        const authority = issuedSession('alice', 'alice-session');
        const ingress = readAuthenticatedClientMutationIngress({
            traceId: 'trace-test-fixture',
            type: AppInboxType.CLIENT_SESSION_DISCONNECT,
            topicId: AppInboxType.CLIENT_SESSION_DISCONNECT,
            resourceId: 'aggregate-ingress-issues',
            contextId: 'wrong-context',
            senderId: 'mallory',
            data: {
                scope: CLIENT_STATE_TEST_SCOPE,
                principalId: 'mallory',
                clientInstanceId: 'browser',
                sessionId: 'mallory-session',
                request: {
                    requestId: 'aggregate-ingress-issues',
                    actorPrincipalId: 'mallory',
                    actorSessionId: 'mallory-session'
                }
            }
        });

        expect(
            validateIssuedClientMutationIngress(
                { ...authority, expiresAtEpochMs: authority.issuedAtEpochMs },
                ingress,
                authority.issuedAtEpochMs + 1
            ).map(({ path, message }) => ({ path, message }))
        ).toEqual([
            {
                path: 'authority.expiresAtEpochMs',
                message: 'Authenticated client mutation session expiry must follow issuance.'
            },
            {
                path: 'authority.expiresAtEpochMs',
                message: 'Authenticated client mutation session is expired.'
            },
            {
                path: 'ingress.principalId',
                message: 'Authenticated client mutation principal differs from issued authority.'
            },
            {
                path: 'ingress.senderId',
                message: 'Authenticated client mutation sender differs from issued authority.'
            },
            {
                path: 'ingress.actorPrincipalId',
                message: 'Authenticated client mutation actor principal differs from issued authority.'
            },
            {
                path: 'ingress.actorSessionId',
                message: 'Authenticated client mutation actor session differs from issued authority.'
            },
            {
                path: 'ingress.sessionId',
                message: 'Authenticated client mutation session differs from issued authority.'
            },
            {
                path: 'ingress.contextId',
                message: 'Authenticated client mutation AppInbox context differs.'
            }
        ]);
    });

    it('returns the exact terminal left for a malformed completed client result', async () => {
        const queue = new TestResourceInbox();
        const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
        const results = new TestResourceInboxResults();
        const database = createAppInboxTestDatabase(queue, results);
        const service = new AppClientInboxService(
            {
                inboxQueueReader: reader,
                resourceInboxRepository: queue,
                resourceInboxResultsRepository: results,
                database,
                clientStateService: createClientStateServiceFixture(),
                holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES
            },
            {
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                serviceId: 'server-12345678',
                wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
                disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
            }
        );
        const authority = issuedSession('alice', 'alice-session');
        const pending = service.writeAuthenticatedEntryUntilCompletion(
            {
                traceId: 'trace-test-fixture',
                type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
                topicId: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
                resourceId: 'malformed-client-result',
                contextId: toAuthenticatedClientMutationContextId({
                    scope: CLIENT_STATE_TEST_SCOPE,
                    principalId: 'alice',
                    callerClientId: authority.clientId,
                    callerSessionId: authority.sessionId
                }),
                senderId: authority.clientId,
                data: {
                    scope: CLIENT_STATE_TEST_SCOPE,
                    principalId: 'alice',
                    request: {
                        username: 'alice',
                        actorPrincipalId: authority.clientId,
                        actorSessionId: authority.sessionId,
                        requestId: 'malformed-client-result'
                    }
                }
            },
            authority
        );

        await vi.waitFor(async () => expect(await readEntries(queue)).toHaveLength(1));
        const [queued] = await readEntries(queue);
        if (queued === undefined) {
            throw new Error('Expected a durable client queue entry');
        }
        const completed = {
            ...queued,
            resource: JSON.stringify({ status: 'ok' }),
            status: EntityStatus.COMPLETED
        };
        await results.replace(completed);
        await queue.enqueue(completed);

        const result = await pending;
        expect(result.right).toBeUndefined();
        expect(result.left).toEqual({
            type: 'app-inbox-failure',
            code: 'app-inbox-result-corrupt',
            status: 500,
            message: 'Persisted AppInbox result is corrupt',
            issues: null,
            denial: null,
            retry: null
        });
    });

    it('answers a session heartbeat whose issued session has expired as a typed failure value before enqueue', async () => {
        const queue = new TestResourceInbox();
        const live = issuedSession('alice', 'alice-session');
        const expired = { ...live, expiresAtEpochMs: Date.now() - 1 };
        const service = new AppClientInboxService(
            {
                inboxQueueReader: new InboxQueueReader(queue, { newLaneConcurrency: 1 }),
                resourceInboxRepository: queue,
                resourceInboxResultsRepository: new TestResourceInboxResults(),
                database: createAppInboxTestDatabase(queue, new TestResourceInboxResults()),
                clientStateService: createClientStateServiceFixture(),
                holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES
            },
            {
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                serviceId: 'server-12345678',
                wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
                disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
            }
        );

        const result = await service.writeAuthenticatedEntryUntilCompletion(
            {
                traceId: 'trace-test-fixture',
                type: AppInboxType.CLIENT_SESSION_HEARTBEAT,
                topicId: AppInboxType.CLIENT_SESSION_HEARTBEAT,
                resourceId: 'teardown-heartbeat',
                contextId: toAuthenticatedClientMutationContextId({
                    scope: CLIENT_STATE_TEST_SCOPE,
                    principalId: 'alice',
                    callerClientId: expired.clientId,
                    callerSessionId: expired.sessionId
                }),
                senderId: expired.clientId,
                data: {
                    scope: CLIENT_STATE_TEST_SCOPE,
                    principalId: 'alice',
                    clientInstanceId: 'browser',
                    sessionId: 'alice-session',
                    request: {
                        generationId: 'generation-1',
                        lastHeartbeatAtEpochMs: 1,
                        expiresAtEpochMs: 2,
                        actorPrincipalId: 'alice',
                        actorSessionId: 'alice-session',
                        requestId: 'teardown-heartbeat'
                    }
                }
            },
            expired
        );

        expect(result.right).toBeUndefined();
        expect(result.left).toEqual({
            type: 'app-inbox-failure',
            code: 'client-mutation-session-expired',
            status: 401,
            message: 'Authenticated client mutation session is expired.',
            issues: [{
                code: 'client-mutation-session-expired',
                path: ['authority', 'expiresAtEpochMs'],
                message: 'Authenticated client mutation session is expired.',
                details: null
            }],
            denial: {
                code: 'client-mutation-session-expired',
                message: 'Authenticated client mutation session is expired.',
                details: null
            },
            retry: null
        });
        expect(await readEntries(queue)).toEqual([]);
    });

    it('rejects forged operation topics and contexts before enqueue', async () => {
        const queue = new TestResourceInbox();
        const authority = issuedSession('alice', 'alice-session');
        const service = new AppClientInboxService(
            {
                inboxQueueReader: new InboxQueueReader(queue, { newLaneConcurrency: 1 }),
                resourceInboxRepository: queue,
                resourceInboxResultsRepository: new TestResourceInboxResults(),
                database: createAppInboxTestDatabase(queue, new TestResourceInboxResults()),
                clientStateService: createClientStateServiceFixture(),
                holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES
            },
            {
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                serviceId: 'server-12345678',
                wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
                disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
            }
        );
        const enqueue = {
            type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
            topicId: AppInboxType.CLIENT_INSTANCE_UPSERT,
            resourceId: 'forged-client-context-request',
            contextId: 'application=wrong:workspace=wrong:principal=alice:caller=alice:session=alice-session',
            senderId: 'alice',
            traceId: 'trace-forged-client-context',
            data: {
                scope: CLIENT_STATE_TEST_SCOPE,
                principalId: 'alice',
                request: {
                    username: 'alice',
                    actorPrincipalId: 'alice',
                    actorSessionId: 'alice-session',
                    requestId: 'forged-client-context-request'
                }
            }
        };

        await expect(service.writeAuthenticatedEntryUntilCompletion(enqueue, authority))
            .rejects.toThrow(/operation|context|identity/i);
        expect(await readEntries(queue)).toEqual([]);
    });

    it('does not trust a persisted Mallory actor claim for Alice authority', async () => {
        const runtimeRepository = new FakeRuntimeStateRepository();
        const authSessions = new AuthSessionRepository(runtimeRepository);
        const mallory = issuedSession('mallory', 'mallory-session');
        await authSessions.putSession(mallory);
        const service = createClientStateService({
            runtimeRepository,
            clientStateEventStore: new InMemoryClientStateEventStore(),
            serviceId: 'server-12345678'
        });
        const command = toClientMutationCommand(
            toUpsertClientPrincipalMutationInput({
                scope: CLIENT_STATE_TEST_SCOPE,
                principalId: 'alice',
                request: {
                    username: 'alice',
                    displayName: 'Mallory controlled',
                    actorPrincipalId: 'mallory',
                    actorSessionId: 'mallory-session',
                    requestId: 'direct-mallory-targets-alice'
                },
                defaultCommandId: 'direct-mallory-targets-alice'
            }),
            {
                traceId: 'trace-app-client-inbox-authentication',
                nowEpochMs: Date.now(),
                serviceId: 'server-12345678',
                wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
                eventId: 'direct-mallory-targets-alice-event',
                attemptCount: 1,
                inboxRowNumber: 1,
                expireAtEpochMs: Date.now() + 60_000,
                disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
            },
            toClientMutationIssuedSessionAuthority(mallory, CLIENT_STATE_TEST_SCOPE, 'upsertPrincipal')
        );
        const read = await service.read(command);
        const computed = computeClientMutation({ command, read });

        assertClientMutationMatchesRecompute({ command, read, computed });
        expect(
            validateClientMutationAuthorityPolicy(command, read).map(({ path }) => path)
        ).toContain('command.authority.principalId');
    });

    it('rejects a durable Mallory authority targeting Alice before any domain write', async () => {
        const queue = new TestResourceInbox();
        const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
        const results = new TestResourceInboxResults();
        const runtimeRepository = new FakeRuntimeStateRepository();
        const database = createAppInboxTestDatabase(queue, results, {
            runtimeRepository
        });
        const authSessions = new AuthSessionRepository(runtimeRepository);
        const mallory = issuedSession('mallory', 'mallory-session');
        await authSessions.putSession(mallory);
        const service = new AppClientInboxService(
            {
                inboxQueueReader: reader,
                resourceInboxRepository: queue,
                resourceInboxResultsRepository: results,
                database: database,
                clientStateService: createClientStateService({
                    runtimeRepository,
                    clientStateEventStore: new InMemoryClientStateEventStore(),
                    serviceId: 'server-12345678'
                }),
                holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES
            },
            {
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                serviceId: 'server-12345678',
                wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
                disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
            }
        );

        const denied = await writeAuthenticatedClientMutation(
            service,
            {
                type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
                resourceId: 'mallory-targets-alice',
                contextId: `${CLIENT_STATE_TEST_SCOPE.applicationId}:${CLIENT_STATE_TEST_SCOPE.workspaceId}:alice`,
                senderId: 'mallory',
                data: {
                    scope: CLIENT_STATE_TEST_SCOPE,
                    principalId: 'alice',
                    request: {
                        username: 'alice',
                        displayName: 'Mallory controlled',
                        actorPrincipalId: 'mallory',
                        requestId: 'mallory-targets-alice'
                    }
                }
            },
            mallory
        );

        expect(denied.right).toBeUndefined();
        expect(denied.left).toMatchObject({
            type: 'app-inbox-failure',
            code: 'client-mutation-authority-denied',
            status: 403,
            message: expect.stringMatching(/principal|authority|authenticated/i)
        });

        expect(
            await createTestClientStateRepository(runtimeRepository).readSnapshot({
                ...CLIENT_STATE_TEST_SCOPE,
                principalId: 'alice'
            })
        ).toBeUndefined();
        expect(database.outboxEntries.size).toBe(0);
    });

    it('rereads revoked durable authority after an outer AppInbox CAS retry', async () => {
        const harness = await createRevokedAuthorityRetryHarness(Date.now);
        const pending = startRevokedAuthorityMutation(harness);

        await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
        await new Promise((resolve) => setTimeout(resolve, 2));
        await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());

        const result = await pending;
        expect(result.left?.message).toMatch(/expired|missing|revoked|authority|authenticated/i);
        expect(harness.wasRevoked()).toBe(true);
        expect(
            await createTestClientStateRepository(harness.runtimeRepository).readSnapshot({
                ...CLIENT_STATE_TEST_SCOPE,
                principalId: 'alice'
            })
        ).toBeUndefined();
        expect(harness.database.outboxEntries.size).toBe(0);
        const [entry] = await readEntries(harness.queue);
        expect(entry.dequeueAudit.attempts).toBe(2);
    });
});

interface RevokedAuthorityRetryHarness {
    readonly alice: IssuedAuthSession;
    readonly database: AppInboxTestDatabase;
    readonly queue: TestResourceInbox;
    readonly reader: InboxQueueReader;
    readonly runtimeRepository: FakeRuntimeStateRepository;
    readonly service: AppClientInboxService;
    wasRevoked(): boolean;
}

async function createRevokedAuthorityRetryHarness(nowEpochMs: () => number): Promise<RevokedAuthorityRetryHarness> {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const runtimeRepository = new FakeRuntimeStateRepository();
    const authSessions = new AuthSessionRepository(runtimeRepository);
    const alice = issuedSession('alice', 'alice-session');
    await authSessions.putSession(alice);
    let injectedConflict = false;
    runtimeRepository.beforeConditionalWrite = async (operation, namespace, key) => {
        if (
            !injectedConflict &&
            operation === 'insertIfAbsent' &&
            namespace === 'client-state:principals'
        ) {
            injectedConflict = true;
            runtimeRepository.data.set(`${namespace}::${key}`, {
                key,
                value: JSON.stringify({ competing: true }),
                expireAtTimestamp: Number.MAX_SAFE_INTEGER,
                updatedTimestamp: new Date(nowEpochMs()).toISOString(),
                revision: 0
            });
        }
    };
    let revoked = false;
    const database = createAppInboxTestDatabase(queue, results, {
        runtimeRepository,
        onTransactionRollback: async () => {
            if (injectedConflict && !revoked) {
                revoked = true;
                await authSessions.deleteSession(alice);
            }
        }
    });
    const service = new AppClientInboxService(
        {
            inboxQueueReader: reader,
            resourceInboxRepository: queue,
            resourceInboxResultsRepository: results,
            database: database,
            clientStateService: createClientStateService({
                runtimeRepository,
                clientStateEventStore: new InMemoryClientStateEventStore(),
                serviceId: 'server-12345678'
            }),
            holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES
        },
        {
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            serviceId: 'server-12345678',
            wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
            disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
        }
    );
    return {
        alice,
        database,
        queue,
        reader,
        runtimeRepository,
        service,
        wasRevoked: () => revoked
    };
}

function startRevokedAuthorityMutation(harness: RevokedAuthorityRetryHarness) {
    return writeAuthenticatedClientMutation(
        harness.service,
        {
            type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
            resourceId: 'alice-revoked-after-conflict',
            contextId: `${CLIENT_STATE_TEST_SCOPE.applicationId}:${CLIENT_STATE_TEST_SCOPE.workspaceId}:alice`,
            senderId: 'alice',
            data: {
                scope: CLIENT_STATE_TEST_SCOPE,
                principalId: 'alice',
                request: {
                    username: 'alice',
                    displayName: 'Must not commit',
                    actorPrincipalId: 'alice',
                    requestId: 'alice-revoked-after-conflict'
                }
            }
        },
        harness.alice
    );
}
