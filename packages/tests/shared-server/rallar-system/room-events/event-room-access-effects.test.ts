import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toEventCourtGuestCredential, toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { TOURNAMENT_ATTEMPTS_NAMESPACE } from '@shared-server/rallar-system/tournaments/tournament-result-repository.ts';
import { decodePersistedALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { changeRoomEvent, createRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';
import type { TournamentMatchBinding } from '@shared/api/tournaments/tournament-types.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { expect, it } from 'vitest';
import {
    commitMutation,
    createRetentionDatabaseFixture,
    prepareMutation,
    requireMutationWrite,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from '../group-state/retention/group-retention-database-fixture.ts';
import { commitEventChange } from './commit-event-change.ts';

it('creates private courts, admits only the claimed same-identity seat and revokes it before reopening the court', async () => {
    const f = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(f);
        const lobbyRef = RETENTION_REF;
        for (const targetPrincipalId of ['registered', 'staying']) {
            const { computed } = await prepareMutation(
                f,
                mutationDescriptor({
                    operation: 'upsertMember',
                    scope: lobbyRef,
                    groupId: lobbyRef.groupId,
                    targetPrincipalId,
                    request: { requestId: `seat-${targetPrincipalId}`, status: 'active', actorPrincipalId: 'owner' }
                })
            );
            await commitMutation(f, requireMutationWrite(computed));
        }
        const courtRef = { ...lobbyRef, groupId: 'court-a' };
        const credential = await toRoomGuestCredential(lobbyRef, '1'.repeat(64));
        const court = await toEventCourtGuestCredential(courtRef, credential.clientId, '3'.repeat(64));
        const sessions = new AuthSessionPersistence(f.runtime);
        const command = {
            action: 'create',
            courts: [{ groupId: courtRef.groupId, capacity: 1 }],
            emptyReturnWindowMs: 12345,
            closesAt: f.nowEpochMs + 30_000
        } as const;
        let event = createRoomEvent({ command, lobby: lobbyRef, organizerId: 'owner', nowEpochMs: f.nowEpochMs });
        const write = async (before: RoomEvent | null, command: RoomEvent.Command) => {
            await commitEventChange(f, {
                before,
                after: event,
                command,
                audience: ['owner', credential.clientId],
                actor: { principalId: command.action === 'claim' ? credential.clientId : 'owner', sessionId: 'owner-session' },
                actorGuestLease: { admittedAtEpochMs: f.nowEpochMs - 3_600_000, expiresAtEpochMs: f.nowEpochMs + 10_800_000 },
                guestTransport: { sessionId: court.sessionId, accessTokenDigest: await hashAuthSecret(court.accessToken) }
            });
        };
        await write(null, command);
        for (const ref of [lobbyRef, courtRef]) {
            expect((await f.repository.readSnapshot(ref))?.group.eventRoom?.emptyReturnWindowMs).toBe(12345);
        }
        expect((await f.repository.readSnapshot(courtRef))?.group).toMatchObject({ kind: 'room', joinMode: 'invite-only', expiresAtEpochMs: command.closesAt });
        const directChange = (operation: 'updateGroup' | 'removeGroupMember', ref = lobbyRef) =>
            operation === 'updateGroup'
                ? prepareMutation(
                    f,
                    mutationDescriptor({
                        scope: ref,
                        groupId: ref.groupId,
                        operation,
                        request: { requestId: 'bypass-close', status: 'archived', actorPrincipalId: 'owner' }
                    })
                )
                : prepareMutation(
                    f,
                    mutationDescriptor({
                        scope: ref,
                        groupId: ref.groupId,
                        operation,
                        targetPrincipalId: credential.clientId,
                        request: { requestId: 'bypass-remove', actorPrincipalId: 'owner' }
                    })
                );
        await expect(directChange('updateGroup')).rejects.toThrow(/event/);
        await expect(directChange('removeGroupMember')).rejects.toThrow(/event/);
        await expect(
            prepareMutation(
                f,
                mutationDescriptor({
                    scope: courtRef,
                    groupId: courtRef.groupId,
                    operation: 'updateGroup',
                    request: { requestId: 'bypass-invitation', guestInvitationVerifier: '4'.repeat(64), actorPrincipalId: 'owner' }
                })
            )
        ).rejects.toThrow(/event/);
        const change = async (cmd: RoomEvent.Command) => {
            const before = event;
            event = changeRoomEvent({ event, command: cmd, principalId: cmd.action === 'close' ? 'owner' : credential.clientId, nowEpochMs: f.nowEpochMs });
            await write(before, cmd);
        };
        await change({ action: 'propose', partyId: 'team', players: [credential.clientId] });
        expect(await sessions.findBySessionId(court.sessionId)).toBeUndefined();
        await change({ action: 'claim', groupId: courtRef.groupId, occurrence: 1, offerRevision: event.courts[0]!.seats[0]!.offerRevision, partyId: 'team' });
        expect((await f.repository.readSnapshot(courtRef))?.members.find((member) => member.principalId === credential.clientId)).toMatchObject({
            role: 'member',
            status: 'active',
            guestLease: { courtSessionId: court.sessionId, expiresAtEpochMs: f.nowEpochMs + 10_800_000 }
        });
        expect(await sessions.findBySessionId(court.sessionId)).toMatchObject({ guestRoom: courtRef, clientId: credential.clientId });
        await change({ action: 'release', groupId: courtRef.groupId, occurrence: 1, requeue: false });
        expect((await f.repository.readSnapshot(courtRef))?.members.find((member) => member.principalId === credential.clientId)?.status).toBe('left');
        expect(await sessions.findBySessionId(court.sessionId)).toBeUndefined();
        const ownerChange = async (cmd: RoomEvent.Command) => {
            const before = event;
            event = changeRoomEvent({ event, command: cmd, principalId: 'owner', nowEpochMs: f.nowEpochMs });
            await write(before, cmd);
        };
        await ownerChange({ action: 'propose', partyId: 'owner-party', players: ['owner'] });
        const occurrence = event.courts[0]!.occurrence;
        await ownerChange({
            action: 'claim',
            groupId: courtRef.groupId,
            occurrence,
            offerRevision: event.courts[0]!.seats[0]!.offerRevision,
            partyId: 'owner-party'
        });
        const connected = await prepareMutation(
            f,
            mutationDescriptor({
                operation: 'connectPresence',
                scope: courtRef,
                groupId: courtRef.groupId,
                sessionId: 'owner-session',
                request: {
                    requestId: 'play-court',
                    principalId: 'owner',
                    generationId: 'play',
                    publicationKey: null,
                    connectionGenerationId: 'play-connection',
                    connectedAtEpochMs: f.nowEpochMs,
                    lastHeartbeatAtEpochMs: f.nowEpochMs,
                    expiresAtEpochMs: f.nowEpochMs + 15_000,
                    actorPrincipalId: 'owner'
                }
            })
        );
        await commitMutation(f, requireMutationWrite(connected.computed));
        await ownerChange({ action: 'release', groupId: courtRef.groupId, occurrence, requeue: false });
        expect((await f.repository.findPresenceAdmissionEntry({ ...courtRef, principalId: 'owner' }))?.value.admittedSessions).toEqual([]);
        await ownerChange({ action: 'remove', targetId: 'registered' });
        await expect(
            prepareMutation(
                f,
                mutationDescriptor({
                    operation: 'createGroupInvite',
                    scope: lobbyRef,
                    groupId: lobbyRef.groupId,
                    targetPrincipalId: 'registered',
                    request: { requestId: 'readmit-removed', actorPrincipalId: 'owner' }
                })
            )
        ).rejects.toThrow(/banned|event/);
        await change({ action: 'propose', partyId: 'team', players: [credential.clientId] });
        await change({
            action: 'claim',
            groupId: courtRef.groupId,
            occurrence: event.courts[0]!.occurrence,
            offerRevision: event.courts[0]!.seats[0]!.offerRevision,
            partyId: 'team'
        });
        const noticesBeforeClose = await readAccessNotices(f);
        await change({ action: 'close' });
        for (const ref of [lobbyRef, courtRef]) {
            expect((await f.repository.readSnapshot(ref))?.group.status).toBe('archived');
        }
        expect(await sessions.findBySessionId(court.sessionId)).toBeUndefined();
        // One for each member who was active at the close: the removed 'registered' hears nothing.
        expect((await readAccessNotices(f)).slice(noticesBeforeClose.length).sort()).toEqual([
            `court-a ${credential.clientId}`,
            'court-a owner',
            'temporary-room owner',
            'temporary-room staying'
        ]);
    }
    finally {
        await f.storage.close();
    }
});

it('makes the room of a tournament match the lobby of an event only once the match is over', async () => {
    const f = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(f);
        const { computed } = await prepareMutation(
            f,
            mutationDescriptor({
                operation: 'updateGroup',
                scope: RETENTION_REF,
                groupId: RETENTION_REF.groupId,
                request: { requestId: 'two-seats', maxMembers: 2, actorPrincipalId: 'owner' }
            })
        );
        await commitMutation(f, requireMutationWrite(computed));
        const command = {
            action: 'create',
            courts: [{ groupId: 'court-a', capacity: 1 }],
            emptyReturnWindowMs: 12_345,
            closesAt: f.nowEpochMs + 30_000
        } as const;
        const attach = async () =>
            await commitEventChange(f, {
                before: null,
                after: createRoomEvent({ command, lobby: RETENTION_REF, organizerId: 'owner', nowEpochMs: f.nowEpochMs }),
                command
            });

        await seedTournamentAttempt(f, 'playing');
        await expect(attach()).rejects.toThrow('Event creation requires an available organizer-owned lobby.');
        await seedTournamentAttempt(f, 'cancelled');
        await attach();
        expect((await f.repository.readSnapshot(RETENTION_REF))?.group.eventRoom).toBeDefined();
    }
    finally {
        await f.storage.close();
    }
});

async function seedTournamentAttempt(fixture: RetentionDatabaseFixture, status: 'playing' | 'cancelled'): Promise<void> {
    const { applicationId, workspaceId } = RETENTION_REF;
    const binding: TournamentMatchBinding = {
        tournamentRef: { applicationId, workspaceId, tournamentId: 'cup' },
        slot: 'final',
        attemptId: 'attempt',
        roomRef: RETENTION_REF,
        gameId: 'game',
        rulesId: 'rules',
        principalIds: ['owner', 'opponent']
    };
    await fixture.runtime.upsert({
        namespace: TOURNAMENT_ATTEMPTS_NAMESPACE,
        key: groupStateGroupStorageKey(RETENTION_REF),
        value: JSON.stringify({ binding, status, startedAtEpochMs: fixture.nowEpochMs }),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    });
}

/** The room and the principal of each row that tells a player to read their access again, in the order written. */
async function readAccessNotices(fixture: RetentionDatabaseFixture): Promise<readonly string[]> {
    const rows = await fixture.storage.sql<
        readonly { ri_resource: string; }[]
    >`select ri_resource from resource_inbox where ri_topic_id = ${AppTopics.viewInvalidated} order by ri_row_id`;
    return rows
        .map((row) => decodeViewInvalidationMessage(decodePersistedALMessageValue(JSON.parse(row.ri_resource))))
        .flatMap((notice) => notice.resource === 'room-access' ? [`${notice.groupId} ${notice.principalId}`] : []);
}
