import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { toUnexpectedAppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { prepareAuthUserRegistration } from '@shared-server/rallar-system/auth/login/prepare-auth-user-registration.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import type { RuntimeStateReadBatchSelection, RuntimeStateReadBatchSelector } from '@shared-server/runtime-state/read-batch/runtime-state-read-batch.ts';
import { selectRuntimeStateReadBatch } from '@shared-server/runtime-state/read-batch/select-runtime-state-read-batch.ts';
import type {
    RuntimeStateEntry,
    RuntimeStateEntryPageOptions,
    RuntimeStateTransactionalRepositoryLike,
    RuntimeStateWriteInput
} from '@shared-server/runtime-state/runtime-state-repository.ts';
import { Either } from '@shared/resilience/Either.ts';

import { createLegacyAuthPasswordVerifier } from '../../../packages/tests/shared-server/rallar-system/auth/legacy-auth-password-verifier.ts';
import { login, type LoginInput } from '../src/services/api-login-service.ts';

const STATIC_CLIENTS = [{ username: 'admin', password: 'admin', clientId: 'admin' }];
const LOGIN_IDENTITY = { requestId: 'LoginServiceRequest_0001', traceId: 'trace-login-service' };
const UNUSED_UPGRADE: LoginInput['appAuthInbox'] = {
    upgradeUserVerifier: () => Promise.reject(new Error('A current verifier needs no upgrade'))
};

test('a registered user with a current verifier logs in without an upgrade', async () => {
    const userRepository = new AuthUserRepository(new FakeRuntimeStateRepository());
    const registered = await prepareAuthUserRegistration(
        { username: 'new-user', password: 'secret', displayName: 'New User' },
        { clientId: 'client-1', capturedAtEpochMs: 1_234 },
        STATIC_CLIENTS
    );
    await userRepository.putUser(registered);

    const session = await login(loginInput(userRepository, { username: 'new-user', password: 'secret' }));

    assert.ok(session);
    assert.equal(session.clientId, registered.clientId);
    assert.equal(session.username, 'new-user');
    assert.equal(await login(loginInput(userRepository, { username: 'new-user', password: 'wrong' })), undefined);
});

test('an explicitly empty static-client policy frees demo client names', async () => {
    const userRepository = new AuthUserRepository(new FakeRuntimeStateRepository());
    const registered = await prepareAuthUserRegistration(
        { username: 'admin', password: 'secret', displayName: 'Runtime Admin' },
        { clientId: 'client-1', capturedAtEpochMs: 1_234 },
        []
    );
    await userRepository.putUser(registered);

    const staticPassword = await login({
        ...loginInput(userRepository, { username: 'admin', password: 'admin' }),
        staticClients: []
    });
    const session = await login({
        ...loginInput(userRepository, { username: 'admin', password: 'secret' }),
        staticClients: []
    });

    assert.equal(staticPassword, undefined);
    assert.ok(session);
    assert.equal(session.clientId, registered.clientId);
});

test('a failed verifier upgrade still logs in on the verified 120,000 row', async () => {
    const userRepository = new AuthUserRepository(new FakeRuntimeStateRepository());
    await userRepository.putUser(await legacyUser());
    const verified = await userRepository.findByNormalizedUsernameEntry('legacy-user');

    const session = await login({
        ...loginInput(userRepository, { username: 'legacy-user', password: 'secret' }),
        appAuthInbox: { upgradeUserVerifier: () => Promise.resolve(Either.ofLeft(toUnexpectedAppInboxFailure())) }
    });

    assert.ok(session && verified);
    assert.deepEqual(session.authority, {
        kind: 'registered-user',
        clientId: 'legacy-client',
        normalizedUsername: 'legacy-user',
        userRevision: verified.entry.revision
    });
});

test('a superseded verifier upgrade verifies once more against the row that won', async () => {
    const userRepository = new AuthUserRepository(new FakeRuntimeStateRepository());
    const winner = await prepareAuthUserRegistration(
        { username: 'legacy-user', password: 'secret' },
        { clientId: 'legacy-client', capturedAtEpochMs: 2_000 }
    );
    await userRepository.putUser(await legacyUser());

    const session = await login({
        ...loginInput(userRepository, { username: 'legacy-user', password: 'secret' }),
        appAuthInbox: {
            upgradeUserVerifier: async () => {
                await userRepository.putUser(winner);
                return Either.ofRight({ outcome: 'superseded', passwordHash: 'unwritten-verifier' });
            }
        }
    });

    const current = await userRepository.findByNormalizedUsernameEntry('legacy-user');
    assert.ok(session && current);
    assert.equal(current.value.passwordHash, winner.passwordHash);
    assert.deepEqual(session.verifiedUser, current);
});

test('a failed verifier upgrade whose write still committed verifies once more against the committed row', async () => {
    const userRepository = new AuthUserRepository(new FakeRuntimeStateRepository());
    const committed = await prepareAuthUserRegistration(
        { username: 'legacy-user', password: 'secret' },
        { clientId: 'legacy-client', capturedAtEpochMs: 2_000 }
    );
    await userRepository.putUser(await legacyUser());

    const session = await login({
        ...loginInput(userRepository, { username: 'legacy-user', password: 'secret' }),
        appAuthInbox: {
            upgradeUserVerifier: async () => {
                await userRepository.putUser(committed);
                return Either.ofLeft(toUnexpectedAppInboxFailure());
            }
        }
    });

    const current = await userRepository.findByNormalizedUsernameEntry('legacy-user');
    assert.ok(session && current);
    assert.equal(current.value.passwordHash, committed.passwordHash);
    assert.deepEqual(session.verifiedUser, current);
});

for (
    const [name, winner] of [
        ['a different password', { password: 'changed', status: 'active' }],
        ['a disabled user', { password: 'secret', status: 'disabled' }]
    ] as const
) {
    test(`a superseded verifier upgrade issues nothing when the row that won holds ${name}`, async () => {
        const userRepository = new AuthUserRepository(new FakeRuntimeStateRepository());
        const registered = await prepareAuthUserRegistration(
            { username: 'legacy-user', password: winner.password },
            { clientId: 'legacy-client', capturedAtEpochMs: 2_000 }
        );
        await userRepository.putUser(await legacyUser());

        const session = await login({
            ...loginInput(userRepository, { username: 'legacy-user', password: 'secret' }),
            appAuthInbox: {
                upgradeUserVerifier: async () => {
                    await userRepository.putUser({ ...registered, status: winner.status });
                    return Either.ofRight({ outcome: 'superseded', passwordHash: 'unwritten-verifier' });
                }
            }
        });

        assert.equal(session, undefined);
    });
}

test('an upgraded verifier whose row no longer holds the derived hash verifies once more', async () => {
    const userRepository = new AuthUserRepository(new FakeRuntimeStateRepository());
    const changed = await prepareAuthUserRegistration(
        { username: 'legacy-user', password: 'changed' },
        { clientId: 'legacy-client', capturedAtEpochMs: 2_000 }
    );
    await userRepository.putUser(await legacyUser());

    const session = await login({
        ...loginInput(userRepository, { username: 'legacy-user', password: 'secret' }),
        appAuthInbox: {
            upgradeUserVerifier: async () => {
                await userRepository.putUser(changed);
                return Either.ofRight({ outcome: 'upgraded', passwordHash: 'derived-but-overwritten' });
            }
        }
    });

    assert.equal(session, undefined);
});

function loginInput(userRepository: AuthUserRepository, request: LoginInput['request']): LoginInput {
    return {
        identity: LOGIN_IDENTITY,
        request,
        userRepository,
        staticClients: STATIC_CLIENTS,
        passwordDerivationAdmission: new AuthPasswordDerivationAdmission({ maxConcurrentDerivations: 1 }),
        appAuthInbox: UNUSED_UPGRADE
    };
}

async function legacyUser() {
    return {
        clientId: 'legacy-client',
        username: 'legacy-user',
        normalizedUsername: 'legacy-user',
        displayName: null,
        ...(await createLegacyAuthPasswordVerifier('secret')),
        roles: ['member'],
        status: 'active' as const,
        createdAtEpochMs: 1_000,
        updatedAtEpochMs: 1_000
    };
}

class FakeRuntimeStateRepository implements RuntimeStateTransactionalRepositoryLike {
    readonly data = new Map<string, RuntimeStateEntry>();

    async begin<T>(
        fn: (repository: RuntimeStateTransactionalRepositoryLike) => Promise<T>
    ): Promise<T> {
        return await fn(this);
    }

    findEntry(
        namespace: string,
        key: string
    ): Promise<RuntimeStateEntry | undefined> {
        const entry = this.data.get(this.toKey(namespace, key));
        return Promise.resolve(entry ? { ...entry } : undefined);
    }

    findAllEntries(namespace: string): Promise<readonly RuntimeStateEntry[]> {
        return Promise.resolve(
            [...this.data.entries()]
                .filter(([compositeKey]) => this.toNamespace(compositeKey) === namespace)
                .map(([, entry]) => ({ ...entry }))
                .sort((left, right) => left.key.localeCompare(right.key))
        );
    }

    findExpiredKeys(): Promise<never> {
        return Promise.reject(new Error('This test reads no expired keys'));
    }

    readRuntimeStateBatch(
        selectors: readonly RuntimeStateReadBatchSelector[]
    ): Promise<readonly RuntimeStateReadBatchSelection[]> {
        return Promise.resolve(selectRuntimeStateReadBatch(
            [...this.data].map(([compositeKey, entry]) => ({
                namespace: this.toNamespace(compositeKey),
                entry
            })),
            selectors
        ));
    }

    findEntriesByPrefix(
        namespace: string,
        keyPrefix: string
    ): Promise<readonly RuntimeStateEntry[]> {
        return Promise.resolve(
            [...this.data.entries()]
                .filter(
                    ([compositeKey]) =>
                        this.toNamespace(compositeKey) === namespace &&
                        this.toStoreKey(compositeKey).startsWith(keyPrefix)
                )
                .map(([, entry]) => ({ ...entry }))
                .sort((left, right) => left.key.localeCompare(right.key))
        );
    }

    async findEntriesByPrefixPage(
        namespace: string,
        keyPrefix: string,
        options: RuntimeStateEntryPageOptions
    ): Promise<readonly RuntimeStateEntry[]> {
        return (await this.findEntriesByPrefix(namespace, keyPrefix))
            .filter((entry) => options.afterKey === undefined || entry.key > options.afterKey)
            .slice(0, options.limit);
    }

    findEntriesByKeys(
        namespace: string,
        keys: readonly string[]
    ): Promise<readonly RuntimeStateEntry[]> {
        const keySet = new Set(keys);
        return Promise.resolve(
            [...this.data.entries()]
                .filter(([compositeKey]) =>
                    this.toNamespace(compositeKey) === namespace &&
                    keySet.has(this.toStoreKey(compositeKey))
                )
                .map(([, entry]) => ({ ...entry }))
                .sort((left, right) => left.key.localeCompare(right.key))
        );
    }

    upsert(
        { namespace, key, value, expireAtTimestamp }: RuntimeStateWriteInput
    ): Promise<void> {
        const compositeKey = this.toKey(namespace, key);
        const current = this.data.get(compositeKey);
        this.data.set(compositeKey, {
            key,
            value,
            expireAtTimestamp,
            updatedTimestamp: new Date().toISOString(),
            revision: current ? current.revision + 1 : 0
        });
        return Promise.resolve();
    }

    deleteByKey(namespace: string, key: string): Promise<void> {
        this.data.delete(this.toKey(namespace, key));
        return Promise.resolve();
    }

    deleteExpired(namespace: string): Promise<number> {
        let deleted = 0;

        for (const [compositeKey, entry] of this.data.entries()) {
            if (this.toNamespace(compositeKey) !== namespace) {
                continue;
            }

            if (entry.expireAtTimestamp > Date.now()) {
                continue;
            }

            this.data.delete(compositeKey);
            deleted += 1;
        }

        return Promise.resolve(deleted);
    }

    private toKey(namespace: string, key: string): string {
        return `${namespace}::${key}`;
    }

    private toNamespace(compositeKey: string): string {
        return compositeKey.split('::', 1)[0] ?? '';
    }

    private toStoreKey(compositeKey: string): string {
        return compositeKey.slice(this.toNamespace(compositeKey).length + 2);
    }
}
