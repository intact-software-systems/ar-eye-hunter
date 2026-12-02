import { describe, expect, it } from 'vitest';

import { verifyAuthUserPassword } from '@shared-server/rallar-system/auth/credentials/auth-password-verifier.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import type { PersistedAuthUser } from '@shared-server/rallar-system/auth/persistence/persisted-auth-user.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { createAuthInboxTestHarness, runAuthInboxCommand } from './auth-app-inbox-test-runtime.ts';
import { createLegacyAuthPasswordVerifier } from './legacy-auth-password-verifier.ts';

describe('AppAuthInboxService user verifier upgrade', () => {
    it('rewrites both user index rows to a 600,000-iteration verifier through AppInbox', async () => {
        const runtime = new FakeRuntimeStateRepository();
        const users = new AuthUserRepository(runtime);
        const auth = createAuthInboxTestHarness(runtime, 'verifier-upgrade-auth');
        const verifiedUser = await writeLegacyUser(users, 'secret');

        const upgraded = await runAuthInboxCommand({
            pending: auth.service.upgradeUserVerifier({
                requestId: 'VerifierUpgradeRequest_0001',
                traceId: 'trace-verifier-upgrade',
                password: 'secret',
                verifiedUser
            }),
            queue: auth.queue,
            reader: auth.reader
        });

        const byUsername = await users.findByNormalizedUsernameEntry('legacy-user');
        const byClientId = await users.findByClientIdEntry('legacy-client');
        expect(upgraded.right?.outcome).toBe('upgraded');
        expect(byUsername?.value).toEqual(byClientId?.value);
        expect(byUsername?.value.passwordIterations).toBe(600_000);
        expect(byUsername?.value.passwordHash).toBe(upgraded.right?.passwordHash);
        expect(byUsername?.entry.revision).toBe(verifiedUser.entry.revision + 1);
        expect(byClientId?.entry.revision).toBe(verifiedUser.entry.revision + 1);
        await expect(verifyAuthUserPassword('secret', requireUser(byUsername?.value))).resolves.toBe(true);
        const [queued] = await auth.queue.readEntries();
        expect(queued?.key.topicId).toBe('AUTH_USER_VERIFIER_UPGRADE');
        expect(queued?.resource.includes('secret"')).toBe(false);
    });

    it('is superseded, writing nothing, when the verified row has already moved on', async () => {
        const runtime = new FakeRuntimeStateRepository();
        const users = new AuthUserRepository(runtime);
        const auth = createAuthInboxTestHarness(runtime, 'verifier-superseded-auth');
        const verifiedUser = await writeLegacyUser(users, 'secret');
        const first = await runAuthInboxCommand({
            pending: auth.service.upgradeUserVerifier({
                requestId: 'VerifierUpgradeRequest_0002',
                traceId: 'trace-verifier-upgrade',
                password: 'secret',
                verifiedUser
            }),
            queue: auth.queue,
            reader: auth.reader
        });
        const afterFirst = await users.findByNormalizedUsernameEntry('legacy-user');

        const second = await runAuthInboxCommand({
            pending: auth.service.upgradeUserVerifier({
                requestId: 'VerifierUpgradeRequest_0003',
                traceId: 'trace-verifier-upgrade',
                password: 'secret',
                verifiedUser
            }),
            queue: auth.queue,
            reader: auth.reader,
            minimumEntries: 2
        });

        expect(first.right?.outcome).toBe('upgraded');
        expect(second.right?.outcome).toBe('superseded');
        await expect(users.findByNormalizedUsernameEntry('legacy-user')).resolves.toEqual(afterFirst);
    });
});

async function writeLegacyUser(users: AuthUserRepository, password: string) {
    await users.putUser({
        clientId: 'legacy-client',
        username: 'legacy-user',
        normalizedUsername: 'legacy-user',
        displayName: null,
        ...(await createLegacyAuthPasswordVerifier(password)),
        roles: ['member'],
        status: 'active',
        createdAtEpochMs: 1_000,
        updatedAtEpochMs: 1_000
    });
    const entry = await users.findByNormalizedUsernameEntry('legacy-user');
    if (entry === undefined) {
        throw new Error('Legacy user fixture was not written');
    }
    return entry;
}

function requireUser(user: PersistedAuthUser | undefined): PersistedAuthUser {
    if (user === undefined) {
        throw new Error('Upgraded user is missing');
    }
    return user;
}
