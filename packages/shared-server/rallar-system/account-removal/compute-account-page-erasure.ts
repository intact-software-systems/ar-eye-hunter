import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { computeRuntimeStateGuardedBatchWrite } from '../../runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import type {
    RuntimeStateGuardedBatchEffect,
    RuntimeStateGuardedBatchGuard,
    RuntimeStateGuardedBatchWrite
} from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateObservations } from '../../runtime-state/observation/runtime-state-observation.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { AppOutboxInsert } from '../app-outbox/app-outbox-insert.ts';
import { AuthMutationRejectedError } from '../auth/mutation/auth-mutation-rejected-error.ts';
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
import type { PersistedAuthUser } from '../auth/persistence/persisted-auth-user.ts';
import type { FriendsProfileRead } from '../friends/friends-mutation-contracts.ts';
import { FRIENDS_PROFILE_NAMESPACE, friendsProfileKey, type FriendsProfile } from '../friends/friends-profile.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { computeViewInvalidationPublication } from '../websocket/outbox/compute-view-invalidation-publication.ts';
import type { AccountPersonalDocument } from './account-personal-documents.ts';
import {
    computeSessionObservations,
    validateAccountRemovalAuthority,
    type AccountRemovalAuthorityRead
} from './account-removal-authority.ts';
import type { AccountPageErased, EraseAccountPageCommand } from './account-removal-command.ts';
import { LOST_REMOVAL_SESSION_MESSAGE } from './account-removal-session.ts';
import type { AccountSharedEdit } from './account-shared-edits.ts';

/** A stored row that goes with the account, under the revision it was read at. */
export interface AccountRow {
    readonly namespace: string;
    readonly key: string;
    readonly revision: number;
}

/** The rows of an account in the order in which they go. */
export interface AccountRows {
    readonly before: readonly AccountRow[];
    /** The removal's session, the session fence and the rows of the account itself, never apart from each other. */
    readonly last: readonly AccountRow[];
}

export interface AccountPageRead extends AccountRemovalAuthorityRead {
    readonly removalSession: RuntimeStateEntryValue<PersistedAuthSession> | null;
    /** Whether a party, an invitation or a match search still names the account. */
    readonly stillNamed: boolean;
    readonly account: RuntimeStateEntryValue<PersistedAuthUser> | null;
    /** The account's own friend list, which each page shortens by its friends, so that no friendship is left half. */
    readonly ownFriendList: FriendsProfileRead | null;
    /** The friend lists of other people that name the account: this page of them. */
    readonly friendLists: readonly FriendsProfileRead[];
    /** The rows of the account itself: this page of them. */
    readonly rows: readonly AccountRow[];
    /** This page of the documents that belong to the account alone. */
    readonly documents: readonly AccountPersonalDocument[];
    /** This page of the edits that still name the account in documents shared with others. */
    readonly sharedEdits: readonly AccountSharedEdit[];
    readonly finished: boolean;
    readonly serviceId: string;
    readonly traceId: string;
    readonly finishedRetentionMs: number;
}

export interface AccountPageComputed {
    readonly storage: RuntimeStateGuardedBatchWrite | null;
    readonly documents: readonly AccountPersonalDocument[];
    readonly sharedEdits: readonly AccountSharedEdit[];
    readonly observations: RuntimeStateObservations;
    readonly outbox: readonly AppOutboxInsert[];
    readonly result: AccountPageErased;
}

export function validateAccountPageErasure(
    command: EraseAccountPageCommand,
    read: AccountPageRead
): readonly AuthMutationRejectedError[] {
    const issues = [...validateAccountRemovalAuthority(command.administrator, read)];
    if (read.account === null) {
        issues.push(new AuthMutationRejectedError('Account not found', 404));
    }
    if (read.account?.value.status === 'active') {
        issues.push(new AuthMutationRejectedError('The account was unblocked while it was being removed', 409));
    }
    if (read.removalSession === null || read.removalSession.value.expiresAtEpochMs <= read.nowEpochMs) {
        issues.push(new AuthMutationRejectedError(LOST_REMOVAL_SESSION_MESSAGE, 409));
    }
    if (read.stillNamed) {
        issues.push(
            new AuthMutationRejectedError('A party or a search still names the account. Send the removal again.', 409)
        );
    }
    return issues;
}

/** The last rows never share a page with a part of the others only: they go together, once nothing else is left. */
export function computeAccountRowPage(
    { before, last }: AccountRows,
    pageSize: number
): Pick<AccountPageRead, 'rows' | 'finished'> {
    const finished = before.length + last.length <= pageSize;
    return { rows: finished ? [...before, ...last] : before.slice(0, pageSize), finished };
}

export function computeAccountPageErasure(
    command: EraseAccountPageCommand,
    read: AccountPageRead
): AccountPageComputed {
    const publication = computeViewInvalidationPublication({
        resource: 'friends',
        scope: null,
        principalIds: read.friendLists.map(({ profile }) => profile.principalId),
        changeId: computeSha256CanonicalJson({ requestId: command.requestId, page: command.page }),
        createdAtEpochMs: read.nowEpochMs,
        retentionMs: read.finishedRetentionMs,
        serviceId: read.serviceId,
        traceId: read.traceId
    });
    const [guard, ...effects] = toPageWrites(command, read);
    return {
        storage: guard === undefined ? null : computeRuntimeStateGuardedBatchWrite({
            guard,
            effects: [
                ...effects.map((effect, index): RuntimeStateGuardedBatchEffect => ({
                    ...effect,
                    effectId: `account-removal:${index}`
                })),
                ...publication.provenance
            ]
        }),
        documents: read.documents,
        sharedEdits: read.sharedEdits,
        observations: computeSessionObservations([
            read.administrator,
            // The last page deletes the removal's session under its revision, which says the same.
            read.rows.some(({ key }) => key === read.removalSession?.entry.key) ? null : read.removalSession
        ]),
        outbox: publication.outbox,
        result: { finished: read.finished, keptRooms: command.keptRooms }
    };
}

function toPageWrites({ clientId }: EraseAccountPageCommand, read: AccountPageRead) {
    return [
        ...read.friendLists.map((friendList) => toFriendListUpdate(friendList, [clientId])),
        ...toOwnFriendListWrites(read),
        ...read.rows.map(({ namespace, key, revision }) => ({
            namespace,
            key,
            operation: 'delete' as const,
            expectedRevision: revision
        }))
    ];
}

export function isNamedInFriendList(profile: FriendsProfile, clientId: string): boolean {
    return profile.contacts.some((contact) => contact.principalId === clientId) ||
        profile.invitations.some((invitation) => invitation.senderPrincipalId === clientId);
}

/** The list itself goes with the last page of friend lists. */
function toOwnFriendListWrites(
    { ownFriendList, friendLists, finished }: AccountPageRead
): readonly RuntimeStateGuardedBatchGuard[] {
    if (ownFriendList === null || ownFriendList.entry === null) {
        return [];
    }
    if (!finished) {
        return [toFriendListUpdate(ownFriendList, friendLists.map(({ profile }) => profile.principalId))];
    }
    const { key, revision } = ownFriendList.entry;
    return [{ operation: 'delete', namespace: FRIENDS_PROFILE_NAMESPACE, key, expectedRevision: revision }];
}

function toFriendListUpdate(
    { entry, profile }: FriendsProfileRead,
    removedIds: readonly string[]
): RuntimeStateGuardedBatchGuard {
    if (entry === null) {
        throw new TypeError('A friend list that names an account is a stored row');
    }
    return {
        operation: 'update',
        namespace: FRIENDS_PROFILE_NAMESPACE,
        key: friendsProfileKey(profile.principalId),
        value: JSON.stringify({
            ...profile,
            contacts: profile.contacts.filter((contact) => !removedIds.includes(contact.principalId)),
            invitations: profile.invitations.filter((invitation) => !removedIds.includes(invitation.senderPrincipalId))
        }),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
        expectedRevision: entry.revision
    };
}
