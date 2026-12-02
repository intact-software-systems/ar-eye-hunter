import { Temporal } from '@js-temporal/polyfill';
import { test } from 'bun:test';
import type { Hono } from 'hono';
import assert from 'node:assert/strict';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { createAuthMutationService } from '@shared-server/rallar-system/auth/auth-mutation-service.ts';
import { createHmacAuthCredentialIssuer } from '@shared-server/rallar-system/auth/credentials/auth-credential-issuer.ts';
import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { verifyAuthUserPassword } from '@shared-server/rallar-system/auth/credentials/auth-password-verifier.ts';
import { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import type { PersistedAuthUser } from '@shared-server/rallar-system/auth/persistence/persisted-auth-user.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { createLegacyAuthPasswordVerifier } from '../../../../packages/tests/shared-server/rallar-system/auth/legacy-auth-password-verifier.ts';
import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';
import { createApiV1TestQueueResilience } from '../api-v1-test-queue-resilience.ts';
import { createConfigRouteTestApp } from '../routes/config-route-test-runtime.ts';
import { readPGliteDatabaseEpochMs, withPGliteSql } from './pglite-auth-test-harness.ts';

const PASSWORD = 'legacy-password';

interface VerifierUpgradeRuntime {
    readonly app: Hono;
    readonly inboxReader: InboxQueueReader;
    readonly users: AuthUserRepository;
}

interface LoginBody {
    readonly clientId: string;
    readonly accessToken: string;
    readonly sessionId: string;
}

test('a login on a 120,000 verifier upgrades both user rows before its session, and only once', async () => {
    await withPGliteSql(async (sql) => {
        const runtime = await createVerifierUpgradeRuntime(sql);
        await writeLegacyUser(runtime.users, 'legacy-alice');

        const first = await pumpUntilSettled(runtime, login(runtime.app, 'LoginVerifierUpgrade_0001', PASSWORD));

        assert.equal(first.status, 200, await first.clone().text());
        const upgraded = await readUserRows(runtime.users, 'legacy-alice');
        assert.equal(upgraded.passwordIterations, 600_000);
        assert.equal(await verifyAuthUserPassword(PASSWORD, upgraded), true);
        assert.deepEqual(await countAppInboxTopics(sql), { AUTH_SESSION_ISSUE: 1, AUTH_USER_VERIFIER_UPGRADE: 1 });

        const retried = await pumpUntilSettled(runtime, login(runtime.app, 'LoginVerifierUpgrade_0001', PASSWORD));
        const next = await pumpUntilSettled(runtime, login(runtime.app, 'LoginVerifierUpgrade_0002', PASSWORD));

        assert.equal(retried.status, 200, await retried.clone().text());
        assert.equal(next.status, 200, await next.clone().text());
        const firstBody = await readLoginBody(first);
        assert.deepEqual(await readLoginBody(retried), firstBody);
        assert.notEqual((await readLoginBody(next)).sessionId, firstBody.sessionId);
        assert.deepEqual(await readUserRows(runtime.users, 'legacy-alice'), upgraded);
        assert.deepEqual(await countAppInboxTopics(sql), { AUTH_SESSION_ISSUE: 2, AUTH_USER_VERIFIER_UPGRADE: 1 });
    });
});

test('a wrong password on a 120,000 verifier upgrades nothing', async () => {
    await withPGliteSql(async (sql) => {
        const runtime = await createVerifierUpgradeRuntime(sql);
        const legacy = await writeLegacyUser(runtime.users, 'legacy-bob');

        const response = await pumpUntilSettled(runtime, login(runtime.app, 'LoginVerifierUpgrade_0003', 'wrong-password', 'legacy-bob'));

        assert.equal(response.status, 401);
        assert.deepEqual(await readUserRows(runtime.users, 'legacy-bob'), legacy);
        assert.deepEqual(await countAppInboxTopics(sql), {});
    });
});

test('a login whose upgrade a concurrent login superseded still issues its session', async () => {
    await withPGliteSql(async (sql) => {
        const runtime = await createVerifierUpgradeRuntime(sql);
        await writeLegacyUser(runtime.users, 'legacy-carol');

        const pending = [
            login(runtime.app, 'LoginVerifierUpgrade_0004', PASSWORD, 'legacy-carol'),
            login(runtime.app, 'LoginVerifierUpgrade_0005', PASSWORD, 'legacy-carol')
        ];
        await waitForNewAppInboxRows(sql, 2);
        const responses = await pumpUntilSettled(runtime, Promise.all(pending));

        assert.deepEqual(responses.map((response) => response.status), [200, 200]);
        assert.deepEqual(await countAppInboxTopics(sql), { AUTH_SESSION_ISSUE: 2, AUTH_USER_VERIFIER_UPGRADE: 2 });
        assert.deepEqual((await readUpgradeOutcomes(sql)).sort(), ['superseded', 'upgraded']);
        assert.equal((await readUserRows(runtime.users, 'legacy-carol')).passwordIterations, 600_000);
    });
});

async function createVerifierUpgradeRuntime(sql: PGliteSql): Promise<VerifierUpgradeRuntime> {
    const runtimeRepository = new PSqlRuntimeStateRepository(sql);
    const nowEpochMs = await readPGliteDatabaseEpochMs(sql);
    const resourceInbox = createPSqlResourceInboxRepository(sql, () => new Date(nowEpochMs));
    const inboxReader = new InboxQueueReader(new PSqlQueueBox(resourceInbox, Temporal.Now.instant), {
        newLaneConcurrency: 1
    });
    const passwordDerivationAdmission = new AuthPasswordDerivationAdmission({ maxConcurrentDerivations: 2 });
    const appAuthInbox = new AppAuthInboxService(
        {
            inboxQueueReader: inboxReader,
            resourceInboxRepository: resourceInbox.entries,
            resourceInboxResultsRepository: new ResourceInboxResultsRepository(sql),
            database: sql,
            authMutationService: createAuthMutationService({ runtimeRepository, serviceId: 'pglite-verifier-upgrade' }),
            credentialIssuer: createHmacAuthCredentialIssuer('pglite-verifier-upgrade-secret-0123456789abcdef'),
            passwordDerivationAdmission
        },
        {
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            serviceId: 'pglite-verifier-upgrade',
            options: {
                waitMaxElapsedMsecs: 20_000,
                waitRetryIntervalMsecs: 1,
                waitMaxRetryIntervalMsecs: 4,
                waitJitterRatio: 0,
                nowEpochMs: Date.now
            },
            authFactNowEpochMs: () => nowEpochMs
        }
    );
    const users = new AuthUserRepository(runtimeRepository);
    const app = createConfigRouteTestApp({ appAuthInbox, authUserRepository: users, passwordDerivationAdmission });
    return { app, inboxReader, users };
}

async function writeLegacyUser(users: AuthUserRepository, username: string): Promise<PersistedAuthUser> {
    const user: PersistedAuthUser = {
        clientId: `${username}-client`,
        username,
        normalizedUsername: username,
        displayName: null,
        ...(await createLegacyAuthPasswordVerifier(PASSWORD)),
        roles: ['member'],
        status: 'active',
        createdAtEpochMs: 1_000,
        updatedAtEpochMs: 1_000
    };
    await users.putUser(user);
    return user;
}

function login(app: Hono, requestId: string, password: string, username = 'legacy-alice'): Promise<Response> {
    return Promise.resolve(app.request(`/api/auth/login/requests/${requestId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password })
    }));
}

/** The test drives the queue itself, so a login's upgrade and its session each need a dequeue pass. */
async function pumpUntilSettled<T>(runtime: VerifierUpgradeRuntime, pending: Promise<T>): Promise<T> {
    let settled = false;
    const observed = pending.finally(() => {
        settled = true;
    });
    while (!settled) {
        await runtime.inboxReader.dequeueInbox(
            InboxQueueReader.INBOX_DEQUEUE_TYPES,
            createApiV1TestQueueResilience()
        );
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return await observed;
}

async function waitForNewAppInboxRows(sql: PGliteSql, count: number): Promise<void> {
    for (let attempt = 0; attempt < 2_000; attempt += 1) {
        const [row] = await sql<{ count: string | number; }[]>`
            select count(*) as count from resource_inbox where ri_type_id = 'APP_INBOX' and ri_status = 'NEW'
        `;
        if (Number(row?.count) >= count) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Fewer than ${count} AppInbox rows were queued`);
}

async function readUserRows(users: AuthUserRepository, username: string): Promise<PersistedAuthUser> {
    const byUsername = await users.findByNormalizedUsername(username);
    const byClientId = await users.findByClientId(`${username}-client`);
    assert.ok(byUsername);
    assert.deepEqual(byClientId, byUsername);
    return byUsername;
}

async function readLoginBody(response: Response): Promise<LoginBody> {
    const body = await response.clone().json() as LoginBody;
    return { clientId: body.clientId, accessToken: body.accessToken, sessionId: body.sessionId };
}

async function countAppInboxTopics(sql: PGliteSql): Promise<Record<string, number>> {
    const rows = await sql<{ topic: string; count: string | number; }[]>`
        select ri_topic_id as topic, count(*) as count from resource_inbox
        where ri_type_id = 'APP_INBOX' group by ri_topic_id order by ri_topic_id
    `;
    return Object.fromEntries(rows.map((row) => [row.topic, Number(row.count)]));
}

async function readUpgradeOutcomes(sql: PGliteSql): Promise<string[]> {
    const rows = await sql<{ resource: string | Record<string, string>; }[]>`
        select ris_resource as resource from resource_inbox_results where ris_topic_id = 'AUTH_USER_VERIFIER_UPGRADE'
    `;
    return rows.map((row) => {
        const text = typeof row.resource === 'string' ? row.resource : JSON.stringify(row.resource);
        return text.includes('superseded') ? 'superseded' : 'upgraded';
    });
}
