import { Temporal } from '@js-temporal/polyfill';
import { it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import { decodeEraseAccountPageCommand, type EraseAccountPageCommand } from '@shared-server/rallar-system/account-removal/account-removal-command.ts';
import { AccountRemovalReader } from '@shared-server/rallar-system/account-removal/account-removal-reader.ts';
import { AccountRemovalService } from '@shared-server/rallar-system/account-removal/account-removal-service.ts';
import type { AccountDeparture } from '@shared-server/rallar-system/account-removal/account-room-departure.ts';
import { toTerminalAppInboxFailure, type AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { authClientIdKey } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import { AUTH_PASSWORD_RESETS_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/persisted-password-reset.ts';
import {
    CLIENT_STATE_INSTANCES_NAMESPACE,
    CLIENT_STATE_PRINCIPALS_NAMESPACE
} from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { FriendsAccountDirectory } from '@shared-server/rallar-system/friends/friends-account-directory.ts';
import { FRIENDS_PROFILE_NAMESPACE, friendsProfileKey } from '@shared-server/rallar-system/friends/friends-profile.ts';
import { FriendsRepository } from '@shared-server/rallar-system/friends/friends-repository.ts';
import { FriendsService } from '@shared-server/rallar-system/friends/friends-service.ts';
import {
    ROOM_TURN_ALERTS_NAMESPACE,
    roomTurnAlertsStorageKey
} from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { FriendsRequest } from '@shared/api/friends/friends-request.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { toDevice } from '../room-move-lists/turn-alerts/room-turn-alert-fixture.ts';

export const REMOVAL_TEST_NOW = Date.now();
/** More friends than one page holds. */
const FRIEND_COUNT = 120;
const PLAYER_SCOPE = { scope: { applicationId: 'app', workspaceId: 'main' }, principalId: 'client-player' };
const PLAYER_SCOPE_KEY = 'app=app:ws=main:principal=client-player';

export async function createRemovalTestWorld() {
    const storage = await createResourceInboxTestStorage('account_removal');
    const runtime = new PSqlRuntimeStateRepository(storage.sql);
    const users = new AuthUserRepository(runtime);
    const sessions = new AuthSessionRepository(runtime);
    const { inbox, reader } = createRemovalQueue(storage.sql);
    const removal = createObservedRemoval({ database: storage.sql, runtime, users, sessions, inbox });
    const friends = createFriendsService({ runtime, users, sessions, inbox });
    inbox.start();
    await putAccount(users, 'client-player', 'Player');
    await putAccount(users, 'operator', 'operator');
    const administrator = await putSession(sessions, 'operator', 'operator');
    await putSession(sessions, 'client-player', 'player');
    return {
        users,
        sessions,
        profiles: new FriendsRepository(runtime),
        database: storage.sql,
        close: storage.close,
        ...removal.controls,
        putDevices: async (count: number) => await putDevices(runtime, count),
        putScopedRow: async (namespace: string, value: object) =>
            await putPlayerRow(runtime, { namespace, key: PLAYER_SCOPE_KEY, value: { ...PLAYER_SCOPE, ...value } }),
        /** What is left of a player's alerts in a room that no removal leaves, such as an archived one. */
        putTurnAlerts: async (principalId: string) => await putTurnAlerts(runtime, principalId),
        putPasswordReset: async (clientId: string) => await putPasswordReset(runtime, clientId),
        befriendEveryone: async () => await befriendEveryone(runtime),
        /** What a connection of the player stores when it closes: the list as it is now, also when none is stored. */
        closeConnection: async () => await putFriends(runtime, 'client-player', []),
        unblock: async () => await putAccount(users, 'client-player', 'Player'),
        /** One friend action of the player in a new session, which needs an account that may sign in. */
        changeFriends: async (request: FriendsRequest) =>
            await runWithQueue(reader, submitFriendsRequest(friends, await putSession(sessions, 'client-player', 'player'), request)),
        readRowsNaming: async (text: string) => await readRowsNaming(storage.sql, text),
        remove: async (changes: Partial<AccountRemovalService.Input> = {}) =>
            await runWithQueue(
                reader,
                removal.service.remove({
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

function createFriendsService({ runtime, users, sessions, inbox }: Omit<RemovalStorage, 'database'>): FriendsService {
    return new FriendsService({
        timing: undefined,
        appInbox: inbox,
        profiles: new FriendsRepository(runtime),
        authSessions: sessions,
        accounts: new FriendsAccountDirectory(users, []),
        groups: { readSnapshotWithAuthorityGuard: async () => undefined },
        nowEpochMs: () => REMOVAL_TEST_NOW
    }, {
        serviceId: 'removal-test',
        finishedRetentionMs: 60_000,
        partyOffersEnabled: false,
        maxContacts: FRIEND_COUNT,
        maxInvitations: 20,
        invitationLifetimeMs: 60_000
    });
}

async function submitFriendsRequest(friends: FriendsService, session: IssuedAuthSession, request: FriendsRequest) {
    const command = {
        principalId: session.clientId,
        sessionId: session.sessionId,
        sessionIssuedAtEpochMs: session.issuedAtEpochMs,
        sessionExpiresAtEpochMs: session.expiresAtEpochMs,
        requestId: crypto.randomUUID(),
        request,
        capturedAtEpochMs: null
    };
    return await friends.mutate.submit({ command, traceId: 'friends-trace' });
}

interface RemovalStorage {
    readonly database: PSqlSql;
    readonly runtime: PSqlRuntimeStateRepository;
    readonly users: AuthUserRepository;
    readonly sessions: AuthSessionRepository;
    readonly inbox: RallarServerAppInbox;
}

/** The removal on real storage, with a clock and stops that the test controls. */
function createObservedRemoval({ database, runtime, users, sessions, inbox }: RemovalStorage) {
    let nowEpochMs = REMOVAL_TEST_NOW;
    let observePage: PageObserver = async () => {};
    let observePartyDeparture = async () => {};
    const readNow = () => nowEpochMs;
    const reader = new AccountRemovalReader(
        { runtime, database, users, sessions, nowEpochMs: readNow },
        { adminClientIds: ['operator'], serviceId: 'removal-test', finishedRetentionMs: 60_000 }
    );
    const interruption = createPageInterruption(inbox);
    const { leave, ...rooms } = createControlledRooms();
    const service = new AccountRemovalService({
        appInbox: interruption.appInbox,
        reader: {
            readClosure: async (command, traceId) => await reader.readClosure(command, traceId),
            isAccountStored: async (clientId) => await reader.isAccountStored(clientId),
            readPage: async (command, traceId) => {
                await observePage(command);
                return await reader.readPage(command, traceId);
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
        rooms: { leave },
        nowEpochMs: readNow
    }, { historyMs: 1_000 });
    return {
        service,
        controls: {
            ...rooms,
            refuseNextPage: interruption.refuseNextPage,
            advanceClock: (elapsedMs: number) => {
                nowEpochMs += elapsedMs;
            },
            observePages: (observer: PageObserver) => {
                observePage = observer;
            },
            observePartyDeparture: (observer: () => Promise<void>) => {
                observePartyDeparture = observer;
            }
        }
    };
}

/** Rooms of which one always keeps the account. The test can refuse one departure or hold it. */
function createControlledRooms() {
    const departures: AccountDeparture[] = [];
    const gates = new Map<string, DepartureGate>();
    let interrupted = false;
    const leave: AccountRemovalService.Dependencies['rooms']['leave'] = async (departure) => {
        await gates.get(departure.requestId)?.pass();
        if (interrupted) {
            interrupted = false;
            return Either.ofLeft(toTerminalAppInboxFailure({ code: 'busy', status: 503, message: 'Busy' }));
        }
        departures.push(departure);
        return Either.ofRight([{ applicationId: 'app', workspaceId: 'main', groupId: 'event-room' }]);
    };
    return {
        leave,
        departures,
        interruptNextDeparture: () => {
            interrupted = true;
        },
        holdDeparture: (requestId: string) => {
            const gate = createDepartureGate();
            gates.set(requestId, gate);
            return gate;
        }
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

export async function putAccount(users: AuthUserRepository, clientId: string, username: string): Promise<void> {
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
        createdAtEpochMs: REMOVAL_TEST_NOW - 100,
        updatedAtEpochMs: REMOVAL_TEST_NOW - 100
    });
}

async function putSession(sessions: AuthSessionRepository, clientId: string, username: string) {
    const session = {
        clientId,
        username,
        sessionId: `${username}-session`,
        accessToken: `${username}-token`,
        issuedAtEpochMs: REMOVAL_TEST_NOW - 100,
        expiresAtEpochMs: REMOVAL_TEST_NOW + 6 * 60 * 60_000
    };
    await sessions.putSession(session);
    return session;
}

async function putTurnAlerts(runtime: PSqlRuntimeStateRepository, principalId: string): Promise<void> {
    const roomRef = { applicationId: 'app', workspaceId: 'main', groupId: 'archived-room' };
    await putPlayerRow(runtime, {
        namespace: ROOM_TURN_ALERTS_NAMESPACE,
        key: roomTurnAlertsStorageKey(roomRef, principalId),
        value: { roomRef, principalId, devices: [{ principalId, revision: 1, subscription: toDevice(principalId) }] }
    });
}

async function putPasswordReset(runtime: PSqlRuntimeStateRepository, clientId: string): Promise<void> {
    const expiresAtEpochMs = REMOVAL_TEST_NOW + 600_000;
    await runtime.upsert({
        namespace: AUTH_PASSWORD_RESETS_NAMESPACE,
        key: authClientIdKey(clientId),
        value: JSON.stringify({ clientId, codeDigest: 'digest', issuedAtEpochMs: REMOVAL_TEST_NOW, expiresAtEpochMs }),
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
