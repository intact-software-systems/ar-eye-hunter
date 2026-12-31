import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import { AccountRemovalReader } from '@shared-server/rallar-system/account-removal/account-removal-reader.ts';
import { AccountRemovalService } from '@shared-server/rallar-system/account-removal/account-removal-service.ts';
import type { AccountDeparture } from '@shared-server/rallar-system/account-removal/account-room-departure.ts';
import { toTerminalAppInboxFailure, type AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { authClientIdKey } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import { AUTH_PASSWORD_RESETS_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/persisted-password-reset.ts';
import { FRIENDS_PROFILE_NAMESPACE, friendsProfileKey } from '@shared-server/rallar-system/friends/friends-profile.ts';
import { FriendsRepository } from '@shared-server/rallar-system/friends/friends-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';

const NOW = Date.now();
/** More friends than one page holds. */
const FRIEND_COUNT = 120;

describe('the removal of an account', { timeout: 60_000 }, () => {
    it('removes the account and its place in every friend list, and repeats the first answer', async () => {
        const world = await createRemovalWorld();
        try {
            await world.befriendEveryone();

            const first = await world.remove();

            expect(first.right).toEqual({
                clientId: 'client-player',
                username: 'Player',
                endedSessionCount: 1,
                removedAtEpochMs: NOW,
                historyKeptUntilEpochMs: NOW + 1_000,
                keptRooms: [{ applicationId: 'app', workspaceId: 'main', groupId: 'event-room' }]
            });
            expect(await world.readRowsNaming('client-player')).toEqual([]);
            expect((await world.profiles.readProfile('friend-7')).profile.contacts).toEqual([]);
            expect((await world.remove()).right).toEqual(first.right);
            expect(world.departures).toHaveLength(1);
        }
        finally {
            await world.close();
        }
    });

    it('removes the unused code for a new password with the account', async () => {
        const world = await createRemovalWorld();
        try {
            await world.putPasswordReset('client-player');
            await world.putPasswordReset('operator');

            expect((await world.remove()).right?.clientId).toBe('client-player');

            expect((await world.users.readPasswordResetEntry('client-player')).value).toBeUndefined();
            expect(await world.readRowsNaming('client-player')).toEqual([]);
            expect((await world.users.readPasswordResetEntry('operator')).value).toBeDefined();
        }
        finally {
            await world.close();
        }
    });

    it('leaves a blocked account when it is interrupted, and the same request finishes it', async () => {
        const world = await createRemovalWorld();
        try {
            world.interruptNextDeparture();

            expect((await world.remove()).left?.status).toBe(503);
            expect((await world.users.findByClientId('client-player'))?.status).toBe('disabled');
            expect(await world.sessions.findByAccessToken('player-token')).toBeUndefined();
            expect((await world.remove()).right?.endedSessionCount).toBe(1);

            expect(await world.users.findByUsername('player')).toBeUndefined();
        }
        finally {
            await world.close();
        }
    });

    it.each([
        { refused: 'another confirmation', input: { confirmUsername: 'player' }, status: 409 },
        { refused: 'an unknown account', input: { username: 'nobody', confirmUsername: 'nobody' }, status: 404 },
        { refused: 'an administrator', input: { username: 'operator', confirmUsername: 'operator' }, status: 409 }
    ])('refuses $refused and changes nothing', async ({ input, status }) => {
        const world = await createRemovalWorld();
        try {
            expect((await world.remove(input)).left?.status).toBe(status);

            expect((await world.users.findByClientId('client-player'))?.status).toBe('active');
            expect((await world.users.findByClientId('operator'))?.status).toBe('active');
            expect(await world.sessions.findByAccessToken('player-token')).toBeDefined();
        }
        finally {
            await world.close();
        }
    });
});

async function createRemovalWorld() {
    const storage = await createResourceInboxTestStorage('account_removal');
    const runtime = new PSqlRuntimeStateRepository(storage.sql);
    const users = new AuthUserRepository(runtime);
    const sessions = new AuthSessionRepository(runtime);
    const { inbox, reader } = createRemovalQueue(storage.sql);
    const departures: AccountDeparture[] = [];
    let interrupted = false;
    const service = new AccountRemovalService({
        appInbox: inbox,
        reader: new AccountRemovalReader({ runtime, database: storage.sql, users, sessions, nowEpochMs: () => NOW }, {
            adminClientIds: ['operator'],
            serviceId: 'removal-test',
            finishedRetentionMs: 60_000
        }),
        parties: { leave: async () => Either.ofRight<AppInboxFailure, true>(true) },
        rooms: {
            leave: async (departure) => {
                if (interrupted) {
                    interrupted = false;
                    return Either.ofLeft(toTerminalAppInboxFailure({ code: 'busy', status: 503, message: 'Busy' }));
                }
                departures.push(departure);
                return Either.ofRight([{ applicationId: 'app', workspaceId: 'main', groupId: 'event-room' }]);
            }
        },
        nowEpochMs: () => NOW
    }, { historyMs: 1_000 });
    inbox.start();
    await putAccount(users, 'client-player', 'Player');
    await putAccount(users, 'operator', 'operator');
    const administrator = await putSession(sessions, 'operator', 'operator');
    await putSession(sessions, 'client-player', 'player');
    const profiles = new FriendsRepository(runtime);
    return {
        users,
        sessions,
        departures,
        profiles,
        close: storage.close,
        interruptNextDeparture: () => {
            interrupted = true;
        },
        putPasswordReset: async (clientId: string) => await putPasswordReset(runtime, clientId),
        befriendEveryone: async () => await befriendEveryone(runtime),
        readRowsNaming: async (text: string) => await readRowsNaming(storage.sql, text),
        remove: async (changes: Partial<AccountRemovalService.Input> = {}) =>
            await runWithQueue(
                reader,
                service.remove({
                    administrator,
                    requestId: 'removal-request',
                    traceId: 'removal-trace',
                    username: 'player',
                    confirmUsername: 'Player',
                    ...changes
                })
            )
    };
}

async function befriendEveryone(runtime: PSqlRuntimeStateRepository): Promise<void> {
    const friendIds = Array.from({ length: FRIEND_COUNT }, (_, index) => `friend-${index}`);
    await putFriends(runtime, 'client-player', friendIds);
    for (const friendId of friendIds) {
        await putFriends(runtime, friendId, ['client-player']);
    }
}

async function readRowsNaming(database: PSqlSql, text: string): Promise<readonly string[]> {
    const rows = await database<readonly { store_namespace: string; }[]>`
        select store_namespace from runtime_state_store
        where store_key || store_value::text like ${`%${text}%`} and store_namespace <> 'ws-outbox-provenance'`;
    return rows.map((row) => row.store_namespace);
}

function createRemovalQueue(database: PSqlSql) {
    const entries = createPSqlResourceInboxRepository(database, () => new Date());
    const reader = new InboxQueueReader(new PSqlQueueBox(entries, Temporal.Now.instant), { newLaneConcurrency: 1 });
    const inbox = new RallarServerAppInbox({
        inboxQueueReader: reader,
        resourceInboxRepository: entries.entries,
        resourceInboxResultsRepository: new ResourceInboxResultsRepository(database),
        database,
        wakeOwningQueue: () => {}
    }, {
        serviceId: 'removal-test',
        finishedRetentionMs: 60_000,
        options: {
            waitMaxElapsedMsecs: 20_000,
            waitRetryIntervalMsecs: 1,
            waitMaxRetryIntervalMsecs: 5,
            waitJitterRatio: 0
        }
    });
    return { inbox, reader };
}

/** Delivers queued commands until the operation that waits for them answers. */
async function runWithQueue<Result>(reader: InboxQueueReader, operation: Promise<Result>): Promise<Result> {
    let settled = false;
    const observed = operation.finally(() => {
        settled = true;
    });
    while (!settled) {
        await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        await new Promise((resolve) => setTimeout(resolve, 1));
    }
    return await observed;
}

async function putAccount(users: AuthUserRepository, clientId: string, username: string): Promise<void> {
    await users.putUser({
        clientId,
        username,
        normalizedUsername: username.toLowerCase(),
        displayName: null,
        passwordHash: 'hash',
        passwordSalt: 'salt',
        passwordAlgorithm: 'pbkdf2-sha256',
        passwordIterations: 1,
        roles: [],
        status: 'active',
        createdAtEpochMs: NOW - 100,
        updatedAtEpochMs: NOW - 100
    });
}

async function putSession(sessions: AuthSessionRepository, clientId: string, username: string) {
    const session = {
        clientId,
        username,
        sessionId: `${username}-session`,
        accessToken: `${username}-token`,
        issuedAtEpochMs: NOW - 100,
        expiresAtEpochMs: NOW + 600_000
    };
    await sessions.putSession(session);
    return session;
}

async function putPasswordReset(runtime: PSqlRuntimeStateRepository, clientId: string): Promise<void> {
    const expiresAtEpochMs = NOW + 600_000;
    await runtime.upsert({
        namespace: AUTH_PASSWORD_RESETS_NAMESPACE,
        key: authClientIdKey(clientId),
        value: JSON.stringify({ clientId, codeDigest: 'digest', issuedAtEpochMs: NOW, expiresAtEpochMs }),
        expireAtTimestamp: expiresAtEpochMs
    });
}

async function putFriends(
    runtime: PSqlRuntimeStateRepository,
    principalId: string,
    friendIds: readonly string[]
): Promise<void> {
    await runtime.upsert({
        namespace: FRIENDS_PROFILE_NAMESPACE,
        key: friendsProfileKey(principalId),
        value: JSON.stringify({
            principalId,
            shareOnline: false,
            contacts: friendIds.map((friendId) => ({ principalId: friendId, status: 'friend' })),
            invitations: []
        }),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    });
}
