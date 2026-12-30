import {
    describe,
    expect,
    it
} from 'vitest';

import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import { computeFriendsMutation, validateFriendsMutation } from '@shared-server/rallar-system/friends/compute-friends-mutation.ts';
import type { FriendsMutationRead, FriendsProfileRead } from '@shared-server/rallar-system/friends/friends-mutation-contracts.ts';
import {
    FRIENDS_PROFILE_NAMESPACE,
    friendsProfileKey,
    type FriendsProfile
} from '@shared-server/rallar-system/friends/friends-profile.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { decodePersistedALMessageRow } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { FriendsRequest } from '@shared/api/friends/friends-request.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { createGroupSnapshot } from '../group-state/snapshot/group-state-snapshot-test-fixtures.ts';

function read(request: FriendsRequest): FriendsMutationRead {
    const snapshot = createGroupSnapshot(1, []);
    return {
        serviceId: 'friends-test',
        traceId: 'trace',
        finishedRetentionMs: 60000,
        peers: [],
        input: {
            principalId: 'alice',
            sessionId: 'alice-session',
            sessionIssuedAtEpochMs: 1,
            sessionExpiresAtEpochMs: 10000,
            requestId: 'request-1',
            capturedAtEpochMs: 10,
            request
        },
        actor: { entry: null, profile: { principalId: 'alice', shareOnline: false, contacts: [], invitations: [] } },
        target: { entry: null, profile: { principalId: 'bob', shareOnline: false, contacts: [], invitations: [] } },
        session: {
            entry: { key: 'session=alice-session', value: '{}', revision: 0, expireAtTimestamp: 10000, updatedTimestamp: '2026-11-01' },
            value: {
                clientId: 'alice',
                username: 'alice',
                sessionId: 'alice-session',
                accessTokenDigest: 'test-digest',
                issuedAtEpochMs: 1,
                expiresAtEpochMs: 10000
            }
        },
        targetAvailable: true,
        destination: {
            snapshot,
            authorityGuard: {
                groupRef: snapshot.group,
                causalGroupRevision: snapshot.group.snapshotVersion,
                entry: {
                    key: groupStateGroupStorageKey(snapshot.group),
                    value: JSON.stringify(snapshot.group),
                    revision: 0,
                    expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                    updatedTimestamp: '2026-11-01'
                }
            }
        },
        nowEpochMs: 20,
        config: { partyOffersEnabled: false, maxContacts: 10, maxInvitations: 10, invitationLifetimeMs: 1000 }
    };
}

function observedProfile(profile: FriendsProfile): FriendsProfileRead {
    return {
        profile,
        entry: {
            key: friendsProfileKey(profile.principalId),
            value: JSON.stringify(profile),
            revision: 1,
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
            updatedTimestamp: '2026-11-04'
        }
    };
}

describe('private friends mutations', () => {
    it('computes both sides before persistence without changing the supplied profiles', () => {
        const before = read({ action: 'request', username: 'bob' });
        const computed = computeFriendsMutation(before);
        expect(computed.result).toEqual({ principalId: 'alice', requestId: 'request-1', status: 'applied' });
        expect(computed.profiles.map((profile) => profile.contacts)).toEqual([
            [{ principalId: 'bob', status: 'outgoing' }],
            [{ principalId: 'alice', status: 'incoming' }]
        ]);
        expect(before.actor.profile.contacts).toEqual([]);
        const writes = [computed.storage!.guardSqlDescriptor, ...computed.storage!.effectSqlDescriptors];
        expect(writes.filter((row) => row.namespace === FRIENDS_PROFILE_NAMESPACE).map((row) => JSON.parse(row.value!).principalId)).toEqual(['alice', 'bob']);
        expect(writes.every((row) => typeof row.expireAtTimestamp === 'string')).toBe(true);
        expect(JSON.parse(computed.observations.observationsJson)).toEqual([
            { namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE, key: 'session=alice-session', revision: 0, value: '{}', expires: '1970-01-01T00:00:10.000Z' }
        ]);
    });

    it('observes the session, an unchanged profile and the visibility audience instead of rewriting them', () => {
        const friend = { principalId: 'bob', status: 'friend' } as const;
        const bob = observedProfile({ principalId: 'bob', shareOnline: false, contacts: [{ principalId: 'alice', status: 'friend' }], invitations: [] });
        const before = read({ action: 'visibility', shareOnline: true });
        const actor = observedProfile({ ...before.actor.profile, contacts: [friend] });
        const visible = computeFriendsMutation({ ...before, actor, target: null, peers: [bob] });
        const rows = [visible.storage!.guardSqlDescriptor, ...visible.storage!.effectSqlDescriptors];
        expect(rows.filter((row) => row.namespace !== 'ws-outbox-provenance').map((row) => row.key)).toEqual([friendsProfileKey('alice')]);
        expect(JSON.parse(visible.observations.observationsJson).map(({ key }: { key: string; }) => key)).toEqual([
            'session=alice-session',
            friendsProfileKey('bob')
        ]);
        const quiet = computeFriendsMutation({ ...before, actor: observedProfile({ ...actor.profile, shareOnline: true }), target: null, peers: [] });
        expect(quiet.result.status).toBe('applied');
        expect(quiet.storage).toBeNull();
        expect(JSON.parse(quiet.observations.observationsJson).map(({ key }: { key: string; }) => key)).toEqual([
            'session=alice-session',
            friendsProfileKey('alice')
        ]);
    });

    it('refuses absent authority, self requests and capacity without prepared writes', () => {
        const before = read({ action: 'request', username: 'bob' });
        for (
            const changed of [
                { ...before, session: null },
                { ...before, target: before.actor },
                { ...before, config: { ...before.config, maxContacts: 0 } }
            ]
        ) {
            const computed = computeFriendsMutation(changed);
            expect(computed.result.status).toBe('refused');
            expect(computed.storage).toBeNull();
        }
    });

    it('only sends an invitation to a mutual friend and never grants room membership', () => {
        const request: FriendsRequest = {
            action: 'invite',
            principalId: 'bob',
            kind: 'room',
            roomRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-1' }
        };
        const before = read(request);
        expect(computeFriendsMutation(before).result).toMatchObject({ status: 'refused', code: 'friend-required' });
        const friends: FriendsMutationRead = {
            ...before,
            actor: { ...before.actor, profile: { ...before.actor.profile, contacts: [{ principalId: 'bob', status: 'friend' }] } },
            target: {
                entry: null,
                profile: { principalId: 'bob', shareOnline: false, contacts: [{ principalId: 'alice', status: 'friend' }], invitations: [] }
            }
        };
        const computed = computeFriendsMutation(friends);
        expect(computed.profiles[1]?.invitations).toEqual([{
            invitationId: 'alice:request-1',
            senderPrincipalId: 'alice',
            kind: 'room',
            roomRef: request.roomRef,
            createdAtEpochMs: 10,
            expiresAtEpochMs: 1010
        }]);
        expect(computeFriendsMutation({ ...friends, destination: null }).result)
            .toMatchObject({ status: 'refused', code: 'destination-unavailable' });
        expect(computeFriendsMutation({ ...friends, nowEpochMs: 1010 }).result)
            .toMatchObject({ status: 'refused', code: 'invitation-expired' });
    });

    it('rejects a cancelled scheduled destination even when its host remains a member', () => {
        const before = read({
            action: 'invite',
            principalId: 'bob',
            kind: 'scheduled-session',
            roomRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-1' }
        });
        const friends: FriendsMutationRead = {
            ...before,
            actor: { ...before.actor, profile: { ...before.actor.profile, contacts: [{ principalId: 'bob', status: 'friend' }] } },
            target: {
                entry: null,
                profile: { principalId: 'bob', shareOnline: false, contacts: [{ principalId: 'alice', status: 'friend' }], invitations: [] }
            }
        };
        const destination = friends.destination!;
        const scheduled: FriendsMutationRead = {
            ...friends,
            destination: {
                ...destination,
                snapshot: {
                    ...destination.snapshot,
                    group: {
                        ...destination.snapshot.group,
                        metadata: { rallarSessionSchedule: { revision: 1, startsAtEpochMs: 100, cancelledAtEpochMs: null } }
                    }
                }
            }
        };
        expect(computeFriendsMutation(scheduled).result.status).toBe('applied');
        const cancelled: FriendsMutationRead = {
            ...scheduled,
            destination: {
                ...scheduled.destination!,
                snapshot: {
                    ...scheduled.destination!.snapshot,
                    group: {
                        ...scheduled.destination!.snapshot.group,
                        metadata: { rallarSessionSchedule: { revision: 2, startsAtEpochMs: 100, cancelledAtEpochMs: 15 } }
                    }
                }
            }
        };
        const refused = computeFriendsMutation(cancelled);
        expect(refused.result).toMatchObject({ status: 'refused', code: 'destination-unavailable' });
        expect(refused.storage).toBeNull();
    });

    it('removes pending invitations in both directions when friendship is removed', () => {
        const before = read({ action: 'remove', principalId: 'bob' });
        const invitation = {
            invitationId: 'old',
            senderPrincipalId: 'bob',
            kind: 'room' as const,
            roomRef: { applicationId: 'relic-hunters', workspaceId: 'default', groupId: 'expedition' },
            createdAtEpochMs: 1,
            expiresAtEpochMs: 1000
        };
        const computed = computeFriendsMutation({
            ...before,
            actor: { entry: null, profile: { ...before.actor.profile, contacts: [{ principalId: 'bob', status: 'friend' }], invitations: [invitation] } },
            target: {
                entry: null,
                profile: {
                    principalId: 'bob',
                    shareOnline: true,
                    contacts: [{ principalId: 'alice', status: 'friend' }],
                    invitations: [{ ...invitation, senderPrincipalId: 'alice' }]
                }
            }
        });
        expect(computed.profiles.map((profile) => profile.invitations)).toEqual([[], []]);
        expect(computed.profiles.map((profile) => profile.contacts)).toEqual([[], []]);
    });

    it('allows withdrawing existing consent even when the other account is unavailable', () => {
        const before = read({ action: 'remove', principalId: 'bob' });
        const computed = computeFriendsMutation({
            ...before,
            targetAvailable: false,
            actor: { ...before.actor, profile: { ...before.actor.profile, contacts: [{ principalId: 'bob', status: 'friend' }] } },
            target: {
                entry: null,
                profile: { principalId: 'bob', shareOnline: false, contacts: [{ principalId: 'alice', status: 'friend' }], invitations: [] }
            }
        });
        expect(computed.result.status).toBe('applied');
        expect(computed.profiles.map((profile) => profile.contacts)).toEqual([[], []]);
    });

    it('allows turning sharing off after an operator lowers contact limits', () => {
        const before = read({ action: 'visibility', shareOnline: false });
        const computed = computeFriendsMutation({
            ...before,
            actor: {
                ...before.actor,
                profile: {
                    ...before.actor.profile,
                    shareOnline: true,
                    contacts: [
                        { principalId: 'bob', status: 'friend' },
                        { principalId: 'carol', status: 'outgoing' }
                    ]
                }
            },
            config: { ...before.config, maxContacts: 1 }
        });
        expect(computed.result.status).toBe('applied');
        expect(computed.profiles[0]?.shareOnline).toBe(false);
    });

    it('changes only the caller visibility and can dismiss only the caller invitations', () => {
        const visible = computeFriendsMutation({ ...read({ action: 'visibility', shareOnline: true }), target: null });
        expect(visible.profiles).toHaveLength(1);
        expect(visible.profiles[0]?.shareOnline).toBe(true);
        const dismissed = computeFriendsMutation({ ...read({ action: 'dismiss', invitationId: 'missing' }), target: null });
        expect(dismissed.result.status).toBe('applied');
        expect(dismissed.profiles).toHaveLength(1);
    });
    it('computes private account notices atomically with both changed profiles and rejects missing publication', () => {
        const computed = computeFriendsMutation(read({ action: 'request', username: 'bob' }));
        const notices = computed.outbox.map((row) => decodeViewInvalidationMessage(decodePersistedALMessageRow(row.entry)));
        expect(notices.map((notice) => notice.principalId)).toEqual(['alice', 'bob']);
        expect(notices.every((notice) => notice.resource === 'friends' && notice.scope === null)).toBe(true);
        expect(computed.storage?.effects.filter((effect) => effect.namespace === 'ws-outbox-provenance')).toHaveLength(2);
        expect(validateFriendsMutation({ ...computed, outbox: [] })).not.toEqual([]);
        const refused = computeFriendsMutation({ ...read({ action: 'request', username: 'bob' }), session: null });
        expect(refused.outbox).toEqual([]);
    });

    it.each(['block', 'unblock'] as const)('refreshes both private offer views on %s without revealing the actor', (action) => {
        const before = read({ action, principalId: 'bob' });
        const blocked = observedProfile({ ...before.actor.profile, contacts: [{ principalId: 'bob', status: 'blocked' }] });
        const mutation = {
            ...before,
            actor: action === 'block' ? before.actor : blocked,
            traceId: 'alice-private-action',
            config: { ...before.config, partyOffersEnabled: true }
        };
        const computed = computeFriendsMutation(mutation);
        const messages = computed.outbox.map((row) => decodePersistedALMessageRow(row.entry));
        expect(messages.map(decodeViewInvalidationMessage)).toEqual([
            { version: 1, resource: 'friends', scope: null, principalId: 'alice', changeId: expect.any(String) },
            { version: 1, resource: 'friends', scope: null, principalId: 'bob', changeId: expect.any(String) }
        ]);
        expect(JSON.stringify(messages[1])).not.toContain('alice');
        expect(computed.storage?.effects.filter((effect) => effect.namespace === 'ws-outbox-provenance')).toHaveLength(2);
        expect(computed.storage?.effects.some((effect) => effect.namespace === FRIENDS_PROFILE_NAMESPACE)).toBe(false);

        const ordinary = computeFriendsMutation({ ...read({ action: 'request', username: 'bob' }), config: mutation.config, traceId: mutation.traceId });
        expect(JSON.stringify(decodePersistedALMessageRow(ordinary.outbox[1]!.entry))).not.toContain('alice-private-action');
        const disabled = computeFriendsMutation({ ...mutation, config: before.config });
        expect(disabled.outbox.map((row) => decodeViewInvalidationMessage(decodePersistedALMessageRow(row.entry)).principalId)).toEqual(['alice']);
        const mutualBlock = computeFriendsMutation({
            ...mutation,
            target: observedProfile({ ...before.target!.profile, contacts: [{ principalId: 'alice', status: 'blocked' }] })
        });
        expect(mutualBlock.outbox.map((row) => decodeViewInvalidationMessage(decodePersistedALMessageRow(row.entry)).principalId)).toEqual(['alice']);
        const repeated = computeFriendsMutation({ ...mutation, actor: action === 'block' ? blocked : before.actor });
        expect(repeated.outbox).toEqual([]);
    });

    it('refreshes each account only once when blocking also removes a friendship', () => {
        const before = read({ action: 'block', principalId: 'bob' });
        const computed = computeFriendsMutation({
            ...before,
            config: { ...before.config, partyOffersEnabled: true },
            actor: observedProfile({ ...before.actor.profile, contacts: [{ principalId: 'bob', status: 'friend' }] }),
            target: observedProfile({ ...before.target!.profile, contacts: [{ principalId: 'alice', status: 'friend' }] })
        });
        expect(computed.outbox.map((row) => decodeViewInvalidationMessage(decodePersistedALMessageRow(row.entry)).principalId)).toEqual(['alice', 'bob']);
    });

    it('invalidates online-sharing only for the actor and mutually consenting peers, leaving unchanged preferences quiet', () => {
        const before = read({ action: 'visibility', shareOnline: true });
        const changed: FriendsMutationRead = {
            ...before,
            actor: {
                ...before.actor,
                profile: {
                    ...before.actor.profile,
                    contacts: [
                        { principalId: 'bob', status: 'friend' },
                        { principalId: 'carol', status: 'friend' }
                    ]
                }
            },
            peers: [
                observedProfile({ principalId: 'bob', shareOnline: false, contacts: [{ principalId: 'alice', status: 'friend' }], invitations: [] }),
                observedProfile({ principalId: 'carol', shareOnline: false, contacts: [{ principalId: 'alice', status: 'blocked' }], invitations: [] })
            ]
        };
        expect(computeFriendsMutation(changed).outbox.map((row) => decodeViewInvalidationMessage(decodePersistedALMessageRow(row.entry)).principalId)).toEqual([
            'alice',
            'bob'
        ]);
        const unchanged = { ...changed, actor: { ...changed.actor, profile: { ...changed.actor.profile, shareOnline: true } } };
        expect(computeFriendsMutation(unchanged).outbox).toEqual([]);
    });
});
