import { describe, expect, it } from 'vitest';

import { createAuthMutationService } from '@shared-server/rallar-system/auth/auth-mutation-service.ts';
import { createHmacAuthCredentialIssuer } from '@shared-server/rallar-system/auth/credentials/auth-credential-issuer.ts';
import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { JsonWireObject, JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { createTestClientStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { createClientStatePhaseTestDriver, failNextClientStateTestOutboxWrite } from '../client-state/client-state-test-runtime.ts';
import { createAppInboxTestResilience, TestResourceInbox, TestResourceInboxResults } from './test-support/app-inbox-resource-fixtures.ts';
import { createAppInboxTestDatabase } from './test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from './test-support/test-app-inbox-finished-retention.ts';

const SCOPE = { applicationId: 'app-1', workspaceId: 'workspace-1' };

describe('AppInbox expired row replacement', () => {
    it('replaces an expired client session by CAS and rolls back a later failure', async () => {
        const nowEpochMs = 10_000;
        const runtime = new FakeRuntimeStateRepository();
        const service = createClientStatePhaseTestDriver(runtime, () => nowEpochMs);
        await service.upsertPrincipal(SCOPE, 'alice', {
            username: 'alice',
            requestId: 'seed-principal'
        });
        await service.upsertInstance(SCOPE, 'alice', 'browser', {
            platform: 'web',
            requestId: 'seed-instance'
        });
        await service.connectSession(SCOPE, 'alice', 'browser', 'session-1', {
            generationId: 'generation-1',
            connectedAtEpochMs: nowEpochMs,
            expiresAtEpochMs: nowEpochMs + 1_000,
            requestId: 'seed-session'
        });
        const [seeded] = await runtime.findAllEntries('client-state:sessions');
        if (!seeded) {
            throw new Error('Expected seeded client session');
        }
        await runtime.upsert({ namespace: 'client-state:sessions', key: seeded.key, value: seeded.value, expireAtTimestamp: nowEpochMs - 1 });
        const expired = await runtime.findEntry('client-state:sessions', seeded.key);
        expect(expired?.revision).toBe(seeded.revision + 1);
        await expect(
            createTestClientStateRepository(runtime).findSession({
                ...SCOPE,
                principalId: 'alice',
                clientInstanceId: 'browser',
                sessionId: 'session-1'
            })
        ).resolves.toBeUndefined();

        failNextClientStateTestOutboxWrite(runtime);
        const replacement = {
            generationId: 'generation-2',
            connectedAtEpochMs: nowEpochMs,
            expiresAtEpochMs: nowEpochMs + 2_000,
            requestId: 'replace-session'
        };
        await expect(
            service.connectSession(SCOPE, 'alice', 'browser', 'session-1', replacement)
        ).rejects.toThrow(/outbox collision/u);
        expect(await runtime.findEntry('client-state:sessions', seeded.key)).toEqual(expired);
        await service.connectSession(SCOPE, 'alice', 'browser', 'session-1', replacement);

        const replaced = await runtime.findEntry('client-state:sessions', seeded.key);
        if (!expired || !replaced) {
            throw new Error('Expected expired client session replacement');
        }
        expect(replaced).toMatchObject({ revision: expired.revision + 1 });
        // The two upserts took rows 1 and 2, the seeded connect row 3.
        expect(readJsonObject(seeded.value, 'Seeded client session')).toMatchObject({ generationVersion: 3 });
        expect(readJsonObject(replaced.value, 'Replaced client session')).toMatchObject({
            generationId: 'generation-2',
            generationVersion: 4
        });
    });

    it('atomically replaces both expired auth session indexes after a CAS conflict', async () => {
        const nowEpochMs = Date.now();
        const runtime = new FakeRuntimeStateRepository();
        const queue = new TestResourceInbox();
        const results = new TestResourceInboxResults();
        const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
        const credentialIssuer = createHmacAuthCredentialIssuer('expired-auth-secret-0123456789abcdef');
        let rollbackCount = 0;
        let rollbackPreservedExpiredIndexes = false;
        const service = new AppAuthInboxService(
            {
                inboxQueueReader: reader,
                resourceInboxRepository: queue,
                resourceInboxResultsRepository: results,
                database: createAppInboxTestDatabase(queue, results, {
                    runtimeRepository: runtime,
                    onTransactionRollback: async () => {
                        rollbackCount += 1;
                        const rolledBack = await Promise.all([
                            runtime.findAllEntries('auth-sessions:by-token'),
                            runtime.findAllEntries('auth-sessions:by-session')
                        ]);
                        rollbackPreservedExpiredIndexes = rolledBack[0][0]?.revision === 0 && rolledBack[1][0]?.revision === 0;
                    }
                }),
                authMutationService: createAuthMutationService({
                    runtimeRepository: runtime,
                    serviceId: 'expired-auth-service'
                }),
                credentialIssuer: credentialIssuer,
                passwordDerivationAdmission: new AuthPasswordDerivationAdmission({ maxConcurrentDerivations: 2 })
            },
            {
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                serviceId: 'expired-auth-service'
            }
        );
        const requestId = 'replace-expired-auth-session';
        const sessionId = `session-${
            (
                await hashAuthSecret(JSON.stringify(['session', requestId, 'alice', 'client-1']))
            ).slice(0, 24)
        }`;
        const accessToken = await credentialIssuer.issueAccessToken(sessionId);
        const accessTokenDigest = await hashAuthSecret(accessToken);
        const oldSession = {
            clientId: 'client-1',
            username: 'alice',
            sessionId,
            accessTokenDigest,
            issuedAtEpochMs: nowEpochMs - 10_000,
            expiresAtEpochMs: nowEpochMs - 1
        };
        const sessions = new AuthSessionRepository(runtime);
        await sessions.insertSessionByTokenDigest(oldSession);
        await sessions.insertSessionBySessionId(oldSession);
        const before = await Promise.all([
            runtime.findAllEntries('auth-sessions:by-token'),
            runtime.findAllEntries('auth-sessions:by-session')
        ]);
        expect(before[0][0]?.revision).toBe(0);
        expect(before[1][0]?.revision).toBe(0);

        let conflictInjected = false;
        runtime.beforeConditionalWrite = async (operation, namespace, key) => {
            if (
                !conflictInjected &&
                operation === 'upsertIfRevision' &&
                namespace === 'auth-sessions:by-session'
            ) {
                conflictInjected = true;
                const current = await runtime.findEntry(namespace, key);
                if (!current) {
                    throw new Error('Expected expired auth session index');
                }
                await runtime.upsert({ namespace, key, value: current.value, expireAtTimestamp: current.expireAtTimestamp });
            }
        };
        const pending = service.issueSession({
            requestId,
            traceId: 'trace-auth-test',
            clientId: 'client-1',
            username: 'alice',
            ttlMs: 60_000,
            authority: {
                kind: 'static-client',
                clientId: 'client-1',
                normalizedUsername: 'alice'
            }
        });
        await queue.waitForEntryCount();
        await reader.dequeueInbox(
            InboxQueueReader.INBOX_DEQUEUE_TYPES,
            createAppInboxTestResilience(1)
        );
        const [afterFirstDequeue] = await queue.readEntries();
        if (afterFirstDequeue?.status === EntityStatus.RETRY) {
            await new Promise((resolve) => setTimeout(resolve, 2));
            await reader.dequeueInbox(
                InboxQueueReader.INBOX_DEQUEUE_TYPES,
                createAppInboxTestResilience()
            );
        }
        await expect(pending).resolves.toMatchObject({
            right: { sessionId, accessToken }
        });
        const after = await Promise.all([
            runtime.findAllEntries('auth-sessions:by-token'),
            runtime.findAllEntries('auth-sessions:by-session')
        ]);
        expect(after[0][0]?.revision).toBe(1);
        expect(after[1][0]?.revision).toBe(1);
        expect(rollbackCount).toBe(1);
        expect(rollbackPreservedExpiredIndexes).toBe(true);
        expect((await queue.readEntries())[0]).toMatchObject({
            status: EntityStatus.COMPLETED,
            dequeueAudit: { attempts: 2 }
        });
    });
});

function readJsonObject(value: string, label: string): JsonWireObject {
    const parsed: JsonWireValue = JSON.parse(value);
    return requireJsonObject(parsed, label);
}

function requireJsonObject(value: JsonWireValue, label: string): JsonWireObject {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError(`${label} must be an object`);
    }
    return value as JsonWireObject;
}
