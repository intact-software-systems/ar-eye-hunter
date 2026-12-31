import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import {
    decodeEraseAccountPageCommand,
    type EraseAccountPageCommand
} from '@shared-server/rallar-system/account-removal/account-removal-command.ts';
import { AccountRemovalReader } from '@shared-server/rallar-system/account-removal/account-removal-reader.ts';
import { AccountRemovalService } from '@shared-server/rallar-system/account-removal/account-removal-service.ts';
import type { AccountDeparture } from '@shared-server/rallar-system/account-removal/account-room-departure.ts';
import { toTerminalAppInboxFailure, type AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { authClientIdKey } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import { AUTH_PASSWORD_RESETS_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/persisted-password-reset.ts';
import {
    CLIENT_STATE_INSTANCES_NAMESPACE,
    CLIENT_STATE_PRINCIPALS_NAMESPACE
} from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { FRIENDS_PROFILE_NAMESPACE, friendsProfileKey } from '@shared-server/rallar-system/friends/friends-profile.ts';
import { FriendsRepository } from '@shared-server/rallar-system/friends/friends-repository.ts';
import { MATCHMAKING_ACCOUNTS_NAMESPACE } from '@shared-server/rallar-system/matchmaking/matchmaking-storage-codec.ts';
import { PARTY_ACCOUNTS_NAMESPACE } from '@shared-server/rallar-system/parties/persistence/party-account.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';

const NOW = Date.now();
/** More friends than one page holds. */
const FRIEND_COUNT = 120;
const PLAYER_SCOPE = { scope: { applicationId: 'app', workspaceId: 'main' }, principalId: 'client-player' };
const PLAYER_SCOPE_KEY = 'app=app:ws=main:principal=client-player';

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

    it('continues after an hour with a session that is live again', async () => {
        const world = await createRemovalWorld();
        try {
            world.interruptNextDeparture();
            const interrupted = await world.remove();
            world.advanceClock(61 * 60_000);

            const continued = await world.remove();

            expect(interrupted.left?.status).toBe(503);
            expect(continued.right).toMatchObject({ endedSessionCount: 1, removedAtEpochMs: NOW });
            expect(world.departures[0]?.session.expiresAtEpochMs).toBeGreaterThan(NOW + 61 * 60_000);
            expect(await world.readRowsNaming('client-player')).toEqual([]);
        }
        finally {
            await world.close();
        }
    });

    it('stops as soon as another removal of the account takes over, which then finishes', async () => {
        const world = await createRemovalWorld();
        try {
            const older = world.holdDeparture('older');
            const newer = world.holdDeparture('newer');
            const first = world.remove({ requestId: 'older' });
            await older.reached;
            const second = world.remove({ requestId: 'newer' });
            await newer.reached;
            older.release();

            expect((await first).left).toMatchObject({ status: 409, message: expect.stringContaining('again') });
            expect((await world.users.findByClientId('client-player'))?.status).toBe('disabled');
            newer.release();

            expect((await second).right).toMatchObject({ clientId: 'client-player', endedSessionCount: 0 });
            expect(await world.readRowsNaming('client-player')).toEqual([]);
        }
        finally {
            await world.close();
        }
    });

    it('keeps both account rows until the last page when the rows are one more than a page', async () => {
        const world = await createRemovalWorld();
        try {
            // With the principal, the removal's session, the session fence and both account rows: 101.
            await world.putDevices(96);
            const seen: (string | undefined)[] = [];
            world.observePages(async ({ scope }) => {
                if (scope === 'account') {
                    seen.push((await world.users.findByUsername('player'))?.clientId);
                }
            });

            expect((await world.remove()).right?.clientId).toBe('client-player');

            expect(seen).toEqual(['client-player', 'client-player']);
            expect(await world.readRowsNaming('client-player')).toEqual([]);
        }
        finally {
            await world.close();
        }
    });

    it('leaves the username row alone when it belongs to another account', async () => {
        const world = await createRemovalWorld();
        try {
            world.observePages(async ({ scope }) => {
                if (scope === 'account') {
                    await putAccount(world.users, 'client-newcomer', 'Player');
                }
            });

            expect((await world.remove()).right?.clientId).toBe('client-player');

            expect((await world.users.findByUsername('player'))?.clientId).toBe('client-newcomer');
        }
        finally {
            await world.close();
        }
    });

    it.each([
        { held: 'a search', namespace: MATCHMAKING_ACCOUNTS_NAMESPACE, value: { searchId: 'search' } },
        { held: 'a party', namespace: PARTY_ACCOUNTS_NAMESPACE, value: { partyId: 'party', invitations: [] } },
        {
            held: 'a party invitation',
            namespace: PARTY_ACCOUNTS_NAMESPACE,
            value: {
                partyId: null,
                invitations: [{ partyId: 'party', invitationId: 'invitation', expiresAtEpochMs: NOW + 60_000 }]
            }
        }
    ])('deletes no row while $held still names the account', async ({ namespace, value }) => {
        const world = await createRemovalWorld();
        try {
            await world.putDevices(1);
            await world.putScopedRow(namespace, value);
            const before = await world.readRowsNaming('principal=client-player');

            expect((await world.remove()).left).toMatchObject({
                status: 409,
                message: expect.stringContaining('Send the removal again')
            });

            expect(await world.readRowsNaming('principal=client-player')).toEqual(before);
        }
        finally {
            await world.close();
        }
    });

    it('leaves the friend lists first, so nobody can invite the account to a party it has left', async () => {
        const world = await createRemovalWorld();
        try {
            await world.befriendEveryone();
            const contacts: number[] = [];
            world.observePartyDeparture(async () => {
                contacts.push((await world.profiles.readProfile('friend-7')).profile.contacts.length);
            });

            await world.remove();

            expect(contacts).toEqual([0]);
        }
        finally {
            await world.close();
        }
    });

    it('still names the rooms it could not leave when it was interrupted between two pages', async () => {
        const world = await createRemovalWorld();
        try {
            await world.putDevices(120);
            world.refuseNextPage(({ scope, page }) => scope === 'account' && page === 1);

            expect((await world.remove()).left?.status).toBe(503);
            expect((await world.remove()).right?.keptRooms).toEqual([
                { applicationId: 'app', workspaceId: 'main', groupId: 'event-room' }
            ]);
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
    const gates = new Map<string, DepartureGate>();
    let interrupted = false;
    let nowEpochMs = NOW;
    let observePage: PageObserver = async () => {};
    let observePartyDeparture = async () => {};
    const readNow = () => nowEpochMs;
    const removalReader = new AccountRemovalReader(
        { runtime, database: storage.sql, users, sessions, nowEpochMs: readNow },
        { adminClientIds: ['operator'], serviceId: 'removal-test', finishedRetentionMs: 60_000 }
    );
    const interruption = createPageInterruption(inbox);
    const service = new AccountRemovalService({
        appInbox: interruption.appInbox,
        reader: {
            readClosure: async (command, traceId) => await removalReader.readClosure(command, traceId),
            isAccountStored: async (clientId) => await removalReader.isAccountStored(clientId),
            readPage: async (command, traceId) => {
                await observePage(command);
                return await removalReader.readPage(command, traceId);
            }
        },
        sessions,
        parties: {
            leave: async () => {
                await observePartyDeparture();
                return Either.ofRight<AppInboxFailure, true>(true);
            }
        },
        searches: { leave: async () => Either.ofRight<AppInboxFailure, true>(true) },
        rooms: {
            leave: async (departure) => {
                await gates.get(departure.requestId)?.pass();
                if (interrupted) {
                    interrupted = false;
                    return Either.ofLeft(toTerminalAppInboxFailure({ code: 'busy', status: 503, message: 'Busy' }));
                }
                departures.push(departure);
                return Either.ofRight([{ applicationId: 'app', workspaceId: 'main', groupId: 'event-room' }]);
            }
        },
        nowEpochMs: readNow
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
        refuseNextPage: interruption.refuseNextPage,
        advanceClock: (elapsedMs: number) => {
            nowEpochMs += elapsedMs;
        },
        observePages: (observer: PageObserver) => {
            observePage = observer;
        },
        observePartyDeparture: (observer: () => Promise<void>) => {
            observePartyDeparture = observer;
        },
        holdDeparture: (requestId: string) => {
            const gate = createDepartureGate();
            gates.set(requestId, gate);
            return gate;
        },
        putDevices: async (count: number) => await putDevices(runtime, count),
        putScopedRow: async (namespace: string, value: object) =>
            await putPlayerRow(runtime, { namespace, key: PLAYER_SCOPE_KEY, value: { ...PLAYER_SCOPE, ...value } }),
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

/** The inbox, as it answers while the database is away for one page of the removal: nothing is stored. */
function createPageInterruption(inbox: RallarServerAppInbox) {
    let isRefused = (_command: EraseAccountPageCommand) => false;
    const register: RallarServerAppInbox['register'] = (registration) => {
        const operation = inbox.register(registration);
        return registration.type !== 'app:account-removal:erase' ? operation : {
            ...operation,
            submit: async (input) => {
                if (!isRefused(decodeEraseAccountPageCommand(input.command))) {
                    return await operation.submit(input);
                }
                isRefused = () => false;
                return Either.ofLeft(toTerminalAppInboxFailure({ code: 'busy', status: 503, message: 'Busy' }));
            }
        };
    };
    return {
        appInbox: { register, commit: inbox.commit.bind(inbox) },
        refuseNextPage: (refuses: (command: EraseAccountPageCommand) => boolean) => {
            isRefused = refuses;
        }
    };
}

type PageObserver = (command: EraseAccountPageCommand) => Promise<void>;

interface DepartureGate {
    readonly reached: Promise<void>;
    readonly release: () => void;
    readonly pass: () => Promise<void>;
}

/** Holds one removal where it leaves its rooms, until the test lets it go on. */
function createDepartureGate(): DepartureGate {
    const reached = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    return {
        reached: reached.promise,
        release: released.resolve,
        pass: async () => {
            reached.resolve();
            await released.promise;
        }
    };
}

/** The player's principal in one scope and its devices; the removal reads their keys and revisions only. */
async function putDevices(runtime: PSqlRuntimeStateRepository, count: number): Promise<void> {
    await putPlayerRow(runtime, { namespace: CLIENT_STATE_PRINCIPALS_NAMESPACE, key: PLAYER_SCOPE_KEY, value: {} });
    for (let index = 0; index < count; index++) {
        await putPlayerRow(runtime, {
            namespace: CLIENT_STATE_INSTANCES_NAMESPACE,
            key: `${PLAYER_SCOPE_KEY}:instance=device-${index}`,
            value: {}
        });
    }
}

interface PlayerRow {
    readonly namespace: string;
    readonly key: string;
    readonly value: object;
}

async function putPlayerRow(runtime: PSqlRuntimeStateRepository, { value, ...row }: PlayerRow): Promise<void> {
    await runtime.upsert({ ...row, value: JSON.stringify(value), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP });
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
        expiresAtEpochMs: NOW + 6 * 60 * 60_000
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
