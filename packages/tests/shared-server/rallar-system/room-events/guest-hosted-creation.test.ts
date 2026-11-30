import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toEventCourtGuestCredential, toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { EventRoomAccessEffects } from '@shared-server/rallar-system/room-events/group-access/event-room-access-effects.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { TemporaryEventService } from '@shared-server/rallar-system/room-events/temporary-event-service.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { expect, it } from 'vitest';
import { createSqlServerAppInbox } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createRetentionDatabaseFixture, RETENTION_REF } from '../group-state/retention/group-retention-database-fixture.ts';

it.each(['success', 'last court fails'] as const)('commits the guest host grant, lobby, event and courts together: %s', async (outcome) => {
    const fixture = await createRetentionDatabaseFixture();
    const nowEpochMs = () => fixture.nowEpochMs;
    const queue = createSqlServerAppInbox({ database: fixture.storage.sql, nowEpochMs });
    const config = { serviceId: 'events', finishedRetentionMs: 3_600_000, organizerIds: [], handoverWindowMs: 1000 };
    const groups = fixture.repository;
    const authSessions = new AuthSessionPersistence(fixture.runtime);
    const roomAccess = new EventRoomAccessEffects({ groups, sessions: authSessions, ...config });
    const service = new TemporaryEventService({ appInbox: queue.inbox, runtime: fixture.runtime, groups, authSessions, roomAccess, nowEpochMs }, config);
    const roomRef = RETENTION_REF;
    const secret = '1'.repeat(64);
    const creator = await toRoomGuestCredential(roomRef, secret);
    const command = {
        roomRef,
        requestId: 'create',
        principalId: creator.clientId,
        capacity: 5,
        lifetimeMs: 120_000,
        emptyReturnWindowMs: 60_000,
        invitationVerifier: 'a'.repeat(64),
        guestTransport: { sessionId: creator.sessionId, accessTokenDigest: await hashAuthSecret(creator.accessToken) },
        courts: [{ groupId: 'east', capacity: 2 }, { groupId: 'west', capacity: 2 }]
    };
    queue.inbox.start();
    try {
        if (outcome === 'last court fails') {
            await fixture.storage
                .sql`ALTER TABLE runtime_state_store ADD CHECK (NOT (store_namespace = 'group-state:groups' AND store_value::jsonb->>'groupId' = 'west'))`;
        }
        const pending = await service.createGuest.enqueue({ command, traceId: 'create' });
        await queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        const result = await pending.right!.wait();
        const event = await new RoomEventRepository(fixture.runtime).read(roomRef);
        if (outcome === 'last court fails') {
            expect(result.left).toBeDefined();
            expect(event).toBeNull();
            for (const groupId of [roomRef.groupId, 'east', 'west']) {
                expect(await groups.findGroup({ ...roomRef, groupId })).toBeUndefined();
            }
            expect(await authSessions.findSessionBySessionIdEntry(creator.sessionId)).toBeUndefined();
            return;
        }
        expect(result.right).toEqual({ revision: 1 });
        expect(event?.value).toMatchObject({ guestHosted: true, organizerId: creator.clientId, courts: command.courts, organizerRecovery: { loss: null } });
        expect(await groups.readSnapshot(roomRef)).toMatchObject({
            group: { maxMembers: 5, eventRoom: { lobbyGroupId: roomRef.groupId }, guestInvitation: { verifier: command.invitationVerifier } },
            members: [{ principalId: creator.clientId, role: 'owner', guestLease: { temporaryManager: true } }]
        });
        expect((await authSessions.findSessionBySessionIdEntry(creator.sessionId))?.value.guestRoom).toEqual(roomRef);
        for (const court of command.courts) {
            expect(await groups.readSnapshot({ ...roomRef, groupId: court.groupId })).toMatchObject({
                group: { maxMembers: court.capacity, ownerPrincipalId: creator.clientId, eventRoom: { lobbyGroupId: roomRef.groupId, organizerPlaying: false } }
            });
        }
        fixture.nowEpochMs += 1000;
        expect((await service.createGuest.submit({ command, traceId: 'retry' })).right).toEqual({ revision: 1 });
        expect((await new RoomEventRepository(fixture.runtime).read(roomRef))?.value.closesAt).toBe(event?.value.closesAt);
        const principalId = creator.clientId;
        const sessionId = creator.sessionId;
        const send = async (mutation: Parameters<typeof service.mutate.enqueue>[0]['command']) => {
            const admitted = await service.mutate.enqueue({ command: mutation, traceId: mutation.requestId });
            await queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            return (await admitted.right!.wait()).right;
        };
        const actor = { lobby: roomRef, principalId, sessionId };
        expect(await send({ ...actor, requestId: 'join-queue', command: { action: 'propose', partyId: 'party', players: [principalId] } })).toBeDefined();
        const courtRef = { ...roomRef, groupId: 'east' };
        const court = await toEventCourtGuestCredential(courtRef, principalId, '2'.repeat(64));
        expect(
            await send({
                ...actor,
                requestId: 'claim',
                command: { action: 'claim', groupId: 'east', occurrence: 1, offerRevision: 2, partyId: 'party' },
                guestTransport: { sessionId: court.sessionId, accessTokenDigest: await hashAuthSecret(court.accessToken) }
            })
        ).toBeDefined();
        expect((await authSessions.findSessionBySessionIdEntry(court.sessionId))?.value.guestRoom).toEqual(courtRef);
        expect(await groups.readSnapshot(courtRef)).toMatchObject({
            group: { eventRoom: { organizerPlaying: true } },
            members: [{ role: 'owner', guestLease: { courtSessionId: court.sessionId } }]
        });
        const admission = await groups.findPresenceAdmissionEntry({ ...courtRef, principalId });
        const playing = {
            ...courtRef,
            principalId,
            updatedAtEpochMs: fixture.nowEpochMs,
            admittedSessions: [{
                sessionId: court.sessionId,
                generationId: 'playing',
                generationVersion: fixture.nowEpochMs,
                connectedAtEpochMs: fixture.nowEpochMs
            }]
        };
        if (admission) {
            await groups.updatePresenceAdmission(playing, admission.entry.revision);
        }
        else {
            await groups.insertPresenceAdmission(playing);
        }
        expect(await send({ ...actor, requestId: 'release', command: { action: 'release', groupId: 'east', occurrence: 1, requeue: false } })).toBeDefined();
        expect((await groups.findPresenceAdmissionEntry({ ...courtRef, principalId }))?.value.admittedSessions).toEqual([]);
        expect(await authSessions.findSessionBySessionIdEntry(court.sessionId)).toBeUndefined();
        expect((await authSessions.findSessionBySessionIdEntry(creator.sessionId))?.value.guestRoom).toEqual(roomRef);
    }
    finally {
        queue.inbox.stop();
        await fixture.storage.close();
    }
});
