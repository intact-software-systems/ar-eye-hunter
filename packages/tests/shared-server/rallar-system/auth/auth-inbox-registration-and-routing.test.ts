import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { createAuthMutationService } from '@shared-server/rallar-system/auth/auth-mutation-service.ts';
import { createHmacAuthCredentialIssuer } from '@shared-server/rallar-system/auth/credentials/auth-credential-issuer.ts';
import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { createAppInboxTestResilience, TestResourceInbox, TestResourceInboxResults } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createAppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { createAuthInboxTestRuntime, type AuthInboxTestRuntime } from './auth-app-inbox-test-runtime.ts';

const AUTH_INBOX_TYPES = [
    'AUTH_USER_REGISTER',
    'AUTH_USER_VERIFIER_UPGRADE',
    'AUTH_SESSION_ISSUE',
    'AUTH_SESSION_LOGOUT',
    'AUTH_WS_TICKET_ISSUE',
    'AUTH_AGENT_SESSION_TICKETS_ISSUE',
    'AUTH_AGENT_SESSION_TICKET_CONSUME',
    'AUTH_ACCOUNT_ACCESS_SET',
    'AUTH_PASSWORD_CHANGE',
    'AUTH_PASSWORD_RESET_ISSUE',
    'AUTH_PASSWORD_RESET'
] as const;

describe('AppAuthInboxService registration', () => {
    it('registers every handler before a queued logout can reach auth state', async () => {
        const queue = new TestResourceInbox();
        const results = new TestResourceInboxResults();
        const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
        const runtime = new FakeRuntimeStateRepository();
        const mutationService = createAuthMutationService({
            runtimeRepository: runtime,
            serviceId: 'auth-registration-service'
        });
        const readCommandKinds: string[] = [];
        const service = new AppAuthInboxService(
            {
                inboxQueueReader: reader,
                resourceInboxRepository: queue,
                resourceInboxResultsRepository: results,
                database: createAppInboxTestDatabase(queue, results, { runtimeRepository: runtime }),
                authMutationService: {
                    ...mutationService,
                    read: async (command) => {
                        readCommandKinds.push(command.kind);
                        return await mutationService.read(command);
                    }
                },
                credentialIssuer: createHmacAuthCredentialIssuer(
                    'auth-registration-secret-0123456789abcdef'
                ),
                passwordDerivationAdmission: new AuthPasswordDerivationAdmission({ maxConcurrentDerivations: 2 })
            },
            {
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                serviceId: 'auth-registration-service'
            }
        );

        expect(readCommandKinds).toEqual([]);

        const pending = service.logoutSession({
            requestId: 'registration-later-invocation',
            traceId: 'trace-auth-test',
            session: {
                clientId: 'client-1',
                username: 'alice',
                sessionId: 'session-1',
                accessToken: 'absent-access-token',
                issuedAtEpochMs: 500,
                expiresAtEpochMs: 2_000
            }
        });
        await queue.waitForEntryCount();
        expect(readCommandKinds).toEqual([]);

        await reader.dequeueInbox(
            InboxQueueReader.INBOX_DEQUEUE_TYPES,
            createAppInboxTestResilience()
        );
        await expect(pending).resolves.toMatchObject({ right: { loggedOut: true } });
        expect(readCommandKinds).toEqual(['logout-session']);
    });
});

it('defines every mandatory auth mutation command at the AppInbox boundary', () => {
    expect(AUTH_INBOX_TYPES.map((type) => AppInboxType[type])).toEqual(AUTH_INBOX_TYPES);
});

it('does not persist session or success results for invalid session TTL intent', async () => {
    const runtimeRepository = new FakeRuntimeStateRepository();
    const auth = createAuthInboxTestRuntime({
        runtimeRepository,
        serviceId: 'auth-test-service',
        credentialSecret: 'invalid-lifecycle-secret-0123456789abcdef'
    });
    const result = await auth.service.issueSession({
        requestId: 'invalid-session-ttl',
        traceId: 'trace-auth-test',
        clientId: 'client-1',
        username: 'alice',
        authority: {
            kind: 'static-client',
            clientId: 'client-1',
            normalizedUsername: 'alice'
        },
        ttlMs: 0
    });

    expect(result.right).toBeUndefined();
    expect(result.left?.status).toBe(400);
    expectSessionStorageEmpty(runtimeRepository);
    expect(
        auth.results
            .allEntries()
            .some(
                (entry) => entry.status === EntityStatus.COMPLETED || entry.resource.includes('session-issued')
            )
    ).toBe(false);
});

function expectSessionStorageEmpty(runtimeRepository: FakeRuntimeStateRepository): void {
    expect(
        [...runtimeRepository.data.keys()].filter(
            (key) => key.startsWith('auth-sessions:by-token::') || key.startsWith('auth-sessions:by-session::')
        )
    ).toEqual([]);
}
