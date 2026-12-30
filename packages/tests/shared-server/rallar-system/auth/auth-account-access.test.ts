import { describe, expect, it } from 'vitest';

import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { createAuthMutationService } from '@shared-server/rallar-system/auth/auth-mutation-service.ts';
import type {
    AuthAccountTarget,
    AuthMutationCommand
} from '@shared-server/rallar-system/auth/mutation/auth-mutation-contracts.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import {
    AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
    AUTH_USERS_BY_USERNAME_NAMESPACE,
    authClientIdKey,
    authNormalizedUsernameKey
} from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import type { AuthUserStatus, PersistedAuthUser } from '@shared-server/rallar-system/auth/persistence/persisted-auth-user.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import type { Either } from '@shared/resilience/Either.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import {
    createAuthInboxTestRuntime,
    runAuthInboxCommand,
    type AuthInboxTestRuntime
} from './auth-app-inbox-test-runtime.ts';

const HOUR_MS = 3_600_000;

describe('blocking and unblocking an account', () => {
    it.each(['username', 'client-id'] as const)('ends every session of the account named by its %s', async (kind) => {
        const world = await createAccountWorld();
        const first = await world.login('player', 'login-1');
        const second = await world.login('player', 'login-2');
        const other = await world.login('neighbour', 'login-3');
        const player = await world.account('player');

        const blocked = await world.setAccess({
            requestId: 'block-1',
            status: 'disabled',
            target: kind === 'username'
                ? { kind, normalizedUsername: 'player' }
                : { kind, clientId: player.clientId }
        });

        expect(blocked.right).toEqual({
            clientId: player.clientId,
            username: 'Player',
            blocked: true,
            endedSessionCount: 2
        });
        expect((await world.account('player')).status).toBe('disabled');
        expect((await world.users.findByClientId(player.clientId))?.status).toBe('disabled');
        expect(await world.sessions.findByAccessToken(first.accessToken)).toBeUndefined();
        expect(await world.sessions.findByAccessToken(second.accessToken)).toBeUndefined();
        expect(await world.sessions.findByAccessToken(other.accessToken)).toBeDefined();
        const notices = world.closeNotices();
        expect(notices.map((notice) => notice.targets.toPeerId).sort()).toEqual(
            [first.sessionId, second.sessionId].sort()
        );
        expect(new Set(notices.map((notice) => notice.id.msgId)).size).toBe(2);
    });

    it('answers a repeated request with its first result, and a second block with nothing left to end', async () => {
        const world = await createAccountWorld();
        await world.login('player', 'login-1');
        const input = {
            requestId: 'block-1',
            status: 'disabled',
            target: { kind: 'username', normalizedUsername: 'player' }
        } as const;

        const first = await world.setAccess(input);

        expect((await world.administer(input)).right).toEqual(first.right);
        expect((await world.setAccess({ ...input, requestId: 'block-2' })).right).toMatchObject({
            blocked: true,
            endedSessionCount: 0
        });
        expect(world.closeNotices()).toHaveLength(1);
    });

    it('opens the account again without giving an ended session back', async () => {
        const world = await createAccountWorld();
        const ended = await world.login('player', 'login-1');
        const target = { kind: 'username', normalizedUsername: 'player' } as const;
        await world.setAccess({ requestId: 'block-1', status: 'disabled', target });

        const opened = await world.setAccess({ requestId: 'unblock-1', status: 'active', target });

        expect(opened.right).toMatchObject({ blocked: false, endedSessionCount: 0 });
        expect((await world.account('player')).status).toBe('active');
        expect(await world.sessions.findByAccessToken(ended.accessToken)).toBeUndefined();
        expect((await world.login('player', 'login-2')).accessToken).toBeDefined();
    });

    it('refuses an administrator as the account, an unknown account and a caller who is no administrator', async () => {
        const world = await createAccountWorld();
        const player = await world.login('player', 'login-1');

        expect((await world.setAccess(blockOf('operator'))).left?.status).toBe(409);
        const bundled = { kind: 'client-id', clientId: 'bundled-administrator' } as const;
        expect((await world.setAccess({ ...blockOf('bundled'), target: bundled })).left?.status).toBe(409);
        expect((await world.setAccess(blockOf('nobody'))).left?.status).toBe(404);
        expect((await world.setAccess({ ...blockOf('neighbour'), administrator: player })).left?.status).toBe(403);
        expect((await world.setAccess({ ...blockOf('operator'), requestId: 'by-player', administrator: player })).left?.status).toBe(403);
        expect((await world.account('neighbour')).status).toBe('active');
    });

    it('refuses an administrator whose session has ended', async () => {
        const world = await createAccountWorld();
        await world.run(world.runtime.service.logoutSession({
            requestId: 'logout-1',
            traceId: 'trace',
            session: world.administrator
        }));

        expect((await world.setAccess(blockOf('player'))).left?.status).toBe(401);
        expect((await world.account('player')).status).toBe('active');
    });

    it('conflicts with a login that runs at the same time, whichever of the two commits first', async () => {
        for (const firstToCommit of ['block', 'login'] as const) {
            const world = await createAccountWorld();
            const service = createAuthMutationService({
                runtimeRepository: world.repository,
                serviceId: 'race',
                adminClientIds: [world.administrator.clientId]
            });
            const prepare = async (command: AuthMutationCommand) => {
                const facts = { kind: command.kind, serviceId: 'race', traceId: 'race' };
                const computed = service.compute(command, await service.read(command), facts);
                expect(service.validate({ command, read: computed.read, facts, computed })).toEqual([]);
                return computed;
            };
            const block = await prepare(await world.blockCommand('player'));
            const login = await prepare(await world.loginCommand('player'));
            const [first, second] = firstToCommit === 'block' ? [block, login] : [login, block];

            await world.runtime.database.begin(async (transaction) => await service.write(transaction, first));

            await expect(
                world.runtime.database.begin(async (transaction) => await service.write(transaction, second))
            ).rejects.toThrow();
        }
    });
});

interface SetAccessInput {
    readonly requestId: string;
    readonly status: AuthUserStatus;
    readonly target: AuthAccountTarget;
    readonly administrator?: IssuedAuthSession;
}

interface CloseNotice {
    readonly id: Readonly<{ msgId: string; }>;
    readonly targets: Readonly<{ toPeerId: string; }>;
}

function blockOf(normalizedUsername: string): SetAccessInput {
    return {
        requestId: `block-${normalizedUsername}`,
        status: 'disabled',
        target: { kind: 'username', normalizedUsername }
    };
}

async function createAccountWorld() {
    const repository = new FakeRuntimeStateRepository();
    const adminClientIds: string[] = [];
    const runtime: AuthInboxTestRuntime = createAuthInboxTestRuntime({
        runtimeRepository: repository,
        serviceId: 'account-access-test',
        credentialSecret: 'account-access-test-secret-0123456789',
        adminClientIds
    });
    const users = new AuthUserRepository(repository);
    const sessions = new AuthSessionRepository(repository);
    let commandCount = 0;
    const run = async <Result>(pending: Promise<Either<AppInboxFailure, Result>>) =>
        await runAuthInboxCommand({ pending, queue: runtime.queue, reader: runtime.reader, minimumEntries: ++commandCount });
    const account = async (normalizedUsername: string) => {
        const user = await users.findByNormalizedUsername(normalizedUsername);
        if (user === undefined) {
            throw new Error(`No account ${normalizedUsername}`);
        }
        return user;
    };
    const loginAuthority = async (normalizedUsername: string) => {
        const entry = await users.findByNormalizedUsernameEntry(normalizedUsername);
        if (entry === undefined) {
            throw new Error(`No account ${normalizedUsername}`);
        }
        return {
            kind: 'registered-user',
            clientId: entry.value.clientId,
            normalizedUsername,
            userRevision: entry.entry.revision
        } as const;
    };
    const login = async (normalizedUsername: string, requestId: string): Promise<IssuedAuthSession> => {
        const authority = await loginAuthority(normalizedUsername);
        const result = await run(runtime.service.issueSession({
            requestId,
            traceId: 'trace',
            clientId: authority.clientId,
            username: (await account(normalizedUsername)).username,
            ttlMs: HOUR_MS,
            authority
        }));
        if (result.right === undefined) {
            throw new Error(`Login failed: ${result.left?.message}`);
        }
        return requireStored(await sessions.findByAccessToken(result.right.accessToken));
    };
    for (const username of ['Operator', 'Player', 'Neighbour']) {
        await writeAccount(repository, username);
    }
    adminClientIds.push((await account('operator')).clientId, 'bundled-administrator');
    const administrator = await login('operator', 'login-operator');
    const administer = async (input: SetAccessInput) => await runtime.service.setAccountAccess({ administrator, traceId: 'trace', ...definedOnly(input) });
    return {
        account,
        administer,
        administrator,
        blockCommand: async (normalizedUsername: string): Promise<AuthMutationCommand> => ({
            version: 1,
            kind: 'set-account-access',
            requestId: 'race-block',
            capturedAtEpochMs: Date.now(),
            administrator: requireStored(await sessions.findBySessionId(administrator.sessionId)),
            target: { kind: 'username', normalizedUsername },
            status: 'disabled'
        }),
        loginCommand: async (normalizedUsername: string): Promise<AuthMutationCommand> => {
            const authority = await loginAuthority(normalizedUsername);
            const capturedAtEpochMs = Date.now();
            return {
                version: 1,
                kind: 'issue-session',
                requestId: 'race-login',
                capturedAtEpochMs,
                authority,
                session: {
                    clientId: authority.clientId,
                    username: (await account(normalizedUsername)).username,
                    sessionId: 'race-session',
                    accessTokenDigest: 'race-token-digest',
                    issuedAtEpochMs: capturedAtEpochMs,
                    expiresAtEpochMs: capturedAtEpochMs + HOUR_MS
                }
            };
        },
        closeNotices: (): readonly CloseNotice[] =>
            [...runtime.database.outboxEntries.values()]
                .map((entry) => JSON.parse(entry.resource) as CloseNotice & { route: { topicId: string; }; })
                .filter((message) => message.route.topicId === 'auth.session.logout'),
        login,
        repository,
        run,
        runtime,
        sessions,
        setAccess: async (input: SetAccessInput) => await run(administer(input)),
        users
    };
}

function definedOnly({ administrator, ...input }: SetAccessInput) {
    return administrator === undefined ? input : { ...input, administrator };
}

async function writeAccount(repository: FakeRuntimeStateRepository, username: string): Promise<void> {
    const normalizedUsername = username.toLowerCase();
    const clientId = `client-${normalizedUsername}`;
    const user: PersistedAuthUser = {
        clientId,
        username,
        normalizedUsername,
        displayName: null,
        passwordHash: 'password-hash',
        passwordSalt: 'password-salt',
        passwordAlgorithm: 'pbkdf2-sha256',
        passwordIterations: 210_000,
        roles: ['user'],
        status: 'active',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1
    };
    for (
        const [namespace, key] of [
            [AUTH_USERS_BY_USERNAME_NAMESPACE, authNormalizedUsernameKey(normalizedUsername)],
            [AUTH_USERS_BY_CLIENT_ID_NAMESPACE, authClientIdKey(clientId)]
        ]
    ) {
        await repository.upsert({
            namespace,
            key,
            value: JSON.stringify(user),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
    }
}

function requireStored<Value>(value: Value | undefined): Value {
    if (value === undefined) {
        throw new Error('Expected a stored value');
    }
    return value;
}
