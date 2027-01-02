import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import { assertRuntimeStateReadBatchResult } from '../../runtime-state/read-batch/assert-runtime-state-read-batch-result.ts';
import type { RuntimeStateReadBatchSelector } from '../../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import type { AuthAccountSessionEntries } from '../auth/mutation/auth-mutation-contracts.ts';
import type { AuthSessionRepository } from '../auth/persistence/auth-session-repository.ts';
import {
    AUTH_SESSIONS_BY_SESSION_NAMESPACE,
    AUTH_USERS_BY_CLIENT_ID_NAMESPACE,
    AUTH_USERS_BY_USERNAME_NAMESPACE,
    authClientIdKey
} from '../auth/persistence/auth-storage-keys.ts';
import type { AuthUserRepository } from '../auth/persistence/auth-user-repository.ts';
import { AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE } from '../auth/persistence/persisted-account-session-fence.ts';
import type { PersistedAuthUser } from '../auth/persistence/persisted-auth-user.ts';
import { AUTH_PASSWORD_RESETS_NAMESPACE } from '../auth/persistence/persisted-password-reset.ts';
import {
    CLIENT_STATE_INSTANCES_NAMESPACE,
    CLIENT_STATE_PRINCIPALS_NAMESPACE,
    CLIENT_STATE_SESSIONS_NAMESPACE
} from '../client-state/persistence/client-state-runtime-namespaces.ts';
import type { FriendsProfileRead } from '../friends/friends-mutation-contracts.ts';
import { FRIENDS_PROFILE_NAMESPACE, friendsProfileKey } from '../friends/friends-profile.ts';
import { decodeFriendsProfileRead } from '../friends/friends-repository.ts';
import { MATCHMAKING_ACCOUNTS_NAMESPACE } from '../matchmaking/matchmaking-storage-codec.ts';
import { PARTY_ACCOUNTS_NAMESPACE } from '../parties/persistence/party-account.ts';
import { ROOM_TURN_ALERTS_NAMESPACE } from '../room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import { readAccountPersonalDocuments } from './account-personal-documents.ts';
import type { AccountRemovalAuthorityRead } from './account-removal-authority.ts';
import type { CloseAccountCommand, EraseAccountPageCommand } from './account-removal-command.ts';
import { readAccountSharedEdits } from './account-shared-edits.ts';
import type { AccountClosureRead } from './compute-account-closure.ts';
import {
    computeAccountRowPage,
    isNamedInFriendList,
    type AccountPageRead,
    type AccountRow,
    type AccountRows
} from './compute-account-page-erasure.ts';
import { isAccountStillNamed } from './is-account-still-named.ts';

const FRIEND_LISTS_PER_PAGE = 50;
/** A document can hold thousands of edits, which go in the same transaction. */
const DOCUMENTS_PER_PAGE = 5;
const SHARED_EDITS_PER_PAGE = 500;
const ACCOUNT_ROWS_PER_PAGE = 100;
const SCAN_PAGE_SIZE = 200;

type StoredAccountRow = AccountRow & RuntimeStateEntry;

interface AccountRowsRead extends Pick<AccountPageRead, 'stillNamed'> {
    readonly rows: AccountRows;
}

const NO_ROWS: AccountRowsRead = { rows: { before: [], last: [] }, stillNamed: false };

export namespace AccountRemovalReader {
    export interface Dependencies {
        readonly runtime: Pick<
            RuntimeStateRepositoryLike,
            'readRuntimeStateBatch' | 'findEntry' | 'findEntriesByPrefixPage'
        >;
        readonly database: PSqlSql;
        readonly users: AuthUserRepository;
        readonly sessions: AuthSessionRepository;
        readonly nowEpochMs: () => number;
    }
    export interface Config {
        readonly adminClientIds: readonly string[];
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
    }
}

/** Everything a removal decides from, read before its transaction opens. */
export class AccountRemovalReader {
    private readonly dependencies: AccountRemovalReader.Dependencies;
    private readonly config: AccountRemovalReader.Config;

    constructor(dependencies: AccountRemovalReader.Dependencies, config: AccountRemovalReader.Config) {
        this.dependencies = dependencies;
        this.config = config;
    }

    async readClosure(command: CloseAccountCommand, traceId: string): Promise<AccountClosureRead> {
        const { users, sessions } = this.dependencies;
        const clientId = (await users.findByUsername(command.username))?.clientId ?? null;
        // Before the sessions: a sign-in that commits after this read then conflicts with the closure.
        const fence = clientId === null ? null : await sessions.findAccountSessionFenceEntry(clientId) ?? null;
        const byClientId = clientId === null ? null : await users.findByClientIdEntry(clientId) ?? null;
        const byUsername = byClientId === null
            ? null
            : await users.findByNormalizedUsernameEntry(byClientId.value.normalizedUsername) ?? null;
        return {
            ...await this.readAuthority(command, clientId),
            byClientId,
            byUsername,
            sessionFence: fence?.entry ?? null,
            sessions: byClientId === null ? [] : await this.readSessions(byClientId.value.clientId),
            serviceId: this.config.serviceId,
            traceId
        };
    }

    async isAccountStored(clientId: string): Promise<boolean> {
        return await this.dependencies.users.findByClientIdEntry(clientId) !== undefined;
    }

    async readPage(command: EraseAccountPageCommand, traceId: string): Promise<AccountPageRead> {
        const account = await this.dependencies.users.findByClientIdEntry(command.clientId) ?? null;
        const friendLists = command.scope === 'friend-lists' ? await this.readFriendLists(command.clientId) : [];
        const authority = await this.readAuthority(command, command.clientId);
        const { rows, stillNamed } = command.scope === 'account' && account !== null
            ? await this.readRows(account.value, authority.nowEpochMs)
            : NO_ROWS;
        const page = computeAccountRowPage(rows, ACCOUNT_ROWS_PER_PAGE);
        const documents = command.scope === 'documents'
            ? await readAccountPersonalDocuments(this.dependencies.database, command.clientId, DOCUMENTS_PER_PAGE + 1)
            : [];
        const sharedEdits = command.scope === 'shared-edits'
            ? await readAccountSharedEdits(this.dependencies.database, command.clientId, SHARED_EDITS_PER_PAGE + 1)
            : [];
        return {
            ...authority,
            account,
            removalSession: await this.dependencies.sessions.findSessionBySessionIdEntry(command.removalSessionId) ??
                null,
            stillNamed,
            ownFriendList: command.scope === 'friend-lists' ? await this.readOwnFriendList(command.clientId) : null,
            friendLists: friendLists.slice(0, FRIEND_LISTS_PER_PAGE),
            rows: page.rows,
            documents: documents.slice(0, DOCUMENTS_PER_PAGE),
            sharedEdits: sharedEdits.slice(0, SHARED_EDITS_PER_PAGE),
            finished: friendLists.length <= FRIEND_LISTS_PER_PAGE && documents.length <= DOCUMENTS_PER_PAGE &&
                sharedEdits.length <= SHARED_EDITS_PER_PAGE && page.finished,
            serviceId: this.config.serviceId,
            traceId,
            finishedRetentionMs: this.config.finishedRetentionMs
        };
    }

    private async readAuthority(
        command: CloseAccountCommand | EraseAccountPageCommand,
        clientId: string | null
    ): Promise<AccountRemovalAuthorityRead> {
        const { adminClientIds } = this.config;
        return {
            administrator:
                await this.dependencies.sessions.findSessionBySessionIdEntry(command.administrator.sessionId) ?? null,
            callerIsAdministrator: adminClientIds.includes(command.administrator.clientId),
            targetIsAdministrator: clientId !== null && adminClientIds.includes(clientId),
            nowEpochMs: Math.max(this.dependencies.nowEpochMs(), command.capturedAtEpochMs ?? 0)
        };
    }

    private async readSessions(clientId: string): Promise<readonly AuthAccountSessionEntries[]> {
        const { sessions } = this.dependencies;
        return await Promise.all((await sessions.listSessionEntriesForClient(clientId)).map(async (bySession) => ({
            bySession,
            byToken: await sessions.findSessionByAccessTokenDigestEntry(bySession.value.accessTokenDigest) ?? null
        })));
    }

    private async readOwnFriendList(clientId: string): Promise<FriendsProfileRead> {
        return decodeFriendsProfileRead(
            clientId,
            await this.dependencies.runtime.findEntry(FRIENDS_PROFILE_NAMESPACE, friendsProfileKey(clientId))
        );
    }

    /** One more than a page at most: whether more remain is all the page needs to know. */
    private async readFriendLists(clientId: string): Promise<readonly FriendsProfileRead[]> {
        const named: FriendsProfileRead[] = [];
        let afterKey: string | undefined;
        while (named.length <= FRIEND_LISTS_PER_PAGE) {
            const page = await this.dependencies.runtime.findEntriesByPrefixPage(
                FRIENDS_PROFILE_NAMESPACE,
                'principal=',
                { afterKey, limit: SCAN_PAGE_SIZE }
            );
            for (const entry of page) {
                const read = decodeFriendsProfileRead(decodeURIComponent(entry.key.slice('principal='.length)), entry);
                if (read.profile.principalId !== clientId && isNamedInFriendList(read.profile, clientId)) {
                    named.push(read);
                }
            }
            if (page.length < SCAN_PAGE_SIZE) {
                break;
            }
            afterKey = page.at(-1)?.key;
        }
        return named;
    }

    /** Device rows first and the account rows last, so an interrupted removal keeps the account it continues from. */
    private async readRows(user: PersistedAuthUser, nowEpochMs: number): Promise<AccountRowsRead> {
        const { clientId } = user;
        const keySuffix = `:principal=${encodeURIComponent(clientId)}`;
        const scoped = [
            PARTY_ACCOUNTS_NAMESPACE,
            MATCHMAKING_ACCOUNTS_NAMESPACE,
            CLIENT_STATE_PRINCIPALS_NAMESPACE,
            ROOM_TURN_ALERTS_NAMESPACE
        ];
        const [parties = [], searches = [], principals = [], turnAlerts = []] = await this.readSelections(
            scoped.map((namespace) => ({
                selectorId: namespace,
                kind: 'suffix',
                namespace,
                keySuffix
            }))
        );
        const devices = await this.readSelections(
            principals.flatMap(({ key }) =>
                [CLIENT_STATE_SESSIONS_NAMESPACE, CLIENT_STATE_INSTANCES_NAMESPACE].map((namespace) => ({
                    selectorId: `${namespace}/${key}`,
                    kind: 'prefix' as const,
                    namespace,
                    keyPrefix: `${key}:`
                }))
            )
        );
        const own = await this.readSelections([
            // A connection that closes after the last page of friend lists stores the empty list again.
            toKeySelector(FRIENDS_PROFILE_NAMESPACE, friendsProfileKey(clientId)),
            toKeySelector(AUTH_PASSWORD_RESETS_NAMESPACE, authClientIdKey(clientId))
        ]);
        return {
            rows: {
                before: [...devices.flat(), ...parties, ...searches, ...turnAlerts, ...principals, ...own.flat()],
                last: await this.readLastRows(user)
            },
            stillNamed: isAccountStillNamed({ parties, searches }, nowEpochMs)
        };
    }

    private async readLastRows({ clientId, normalizedUsername }: PersistedAuthUser): Promise<AccountRows['last']> {
        const sessions = await this.dependencies.sessions.listSessionEntriesForClient(clientId);
        const byUsername = await this.dependencies.users.findByNormalizedUsernameEntry(normalizedUsername);
        const byClientId = await this.readSelections([
            ...sessions.map(({ entry }) => toKeySelector(AUTH_SESSIONS_BY_SESSION_NAMESPACE, entry.key)),
            toKeySelector(AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE, authClientIdKey(clientId)),
            toKeySelector(AUTH_USERS_BY_CLIENT_ID_NAMESPACE, authClientIdKey(clientId))
        ]);
        return [
            ...byClientId.flat(),
            // The username belongs to somebody else once another account has registered it.
            ...byUsername?.value.clientId === clientId
                ? [{ ...byUsername.entry, namespace: AUTH_USERS_BY_USERNAME_NAMESPACE }]
                : []
        ];
    }

    private async readSelections(
        selectors: readonly RuntimeStateReadBatchSelector[]
    ): Promise<readonly (readonly StoredAccountRow[])[]> {
        if (selectors.length === 0) {
            return [];
        }
        const selections = assertRuntimeStateReadBatchResult(
            selectors,
            await this.dependencies.runtime.readRuntimeStateBatch(selectors)
        );
        return selections.map(({ entries }, index) =>
            entries.map((entry) => ({ ...entry, namespace: selectors[index]!.namespace }))
        );
    }
}

function toKeySelector(namespace: string, key: string): RuntimeStateReadBatchSelector {
    return { selectorId: `${namespace}/${key}`, kind: 'key', namespace, key };
}
