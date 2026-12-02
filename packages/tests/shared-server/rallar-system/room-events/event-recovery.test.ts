import { expect, it, vi } from 'vitest';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { TemporaryEventService } from '@shared-server/rallar-system/room-events/temporary-event-service.ts';
import { EventRoomAccessEffects } from '@shared-server/rallar-system/room-events/group-access/event-room-access-effects.ts';
import { createSqlServerAppInbox } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createTestAuthSession } from '../group-state/group-state-test-runtime.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { commitMutation, createRetentionDatabaseFixture, prepareMutation, requireMutationWrite, RETENTION_REF, seedRetentionRoom } from '../group-state/retention/group-retention-database-fixture.ts';

it('invalidates an earlier loss after any organizer session returns and fences the later claim', async () => {
    const f = await createRetentionDatabaseFixture();
    const nowEpochMs = () => f.nowEpochMs;
    const queue = createSqlServerAppInbox({ database: f.storage.sql, nowEpochMs });
    try {
        await seedRetentionRoom(f);
        const staff = createTestAuthSession('staff');
        await new AuthSessionRepository(f.runtime).putSession(staff);
        const config = { serviceId: 'events', handoverWindowMs: 1000, finishedRetentionMs: 3_600_000, organizerIds: ['owner', 'staff'] };
        const authSessions = new AuthSessionPersistence(f.runtime);
        const groups = f.repository;
        const roomAccess = new EventRoomAccessEffects({ groups, sessions: authSessions, ...config });
        const service = new TemporaryEventService({ appInbox: queue.inbox, runtime: f.runtime, groups, authSessions, roomAccess, nowEpochMs }, config);
        queue.inbox.start();
        const actor = (who: typeof staff) => ({ principalId: who.clientId, sessionId: who.sessionId });
        const send = async (who: typeof staff, command: RoomEvent.Command) => {
            const id = crypto.randomUUID();
            const queued = await service.mutate.enqueue({ command: { ...actor(who), command, lobby: RETENTION_REF, requestId: id }, traceId: id });
            if (queued.left) throw new Error(queued.left.message);
            await queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            return queued.right!.wait();
        };
        expect((await send(f.owner, { action: 'create', courts: [{ groupId: 'one', capacity: 2 }], closesAt: nowEpochMs() + 300_000,
            organizerRecovery: { graceMs: 100, tierWindowMs: 200 } })).left).toBeFalsy();
        const lobby = RETENTION_REF;
        const invite = await prepareMutation(f, mutationDescriptor({ scope: lobby, groupId: lobby.groupId, operation: 'createGroupInvite',
            targetPrincipalId: 'staff', request: { requestId: 'invite', actorPrincipalId: 'owner' } }));
        await commitMutation(f, requireMutationWrite(invite.computed));
        const join = await prepareMutation({ ...f, owner: staff }, mutationDescriptor({ scope: lobby, groupId: lobby.groupId,
            operation: 'acceptGroupInvite', request: { requestId: 'join', actorPrincipalId: 'staff' } }));
        await commitMutation(f, requireMutationWrite(join.computed));
        async function connect(who: typeof staff, generationId: string, lease: number) {
            const mutation = await prepareMutation({ ...f, owner: who }, mutationDescriptor({ scope: lobby, groupId: lobby.groupId,
                operation: 'connectPresence', sessionId: who.sessionId, request: { ...actor(who), principalId: who.clientId,
                    actorPrincipalId: who.clientId, requestId: generationId, generationId, connectionGenerationId: generationId,
                    publicationKey: null, connectedAtEpochMs: nowEpochMs(), lastHeartbeatAtEpochMs: nowEpochMs(), expiresAtEpochMs: nowEpochMs() + lease } }));
            await commitMutation(f, requireMutationWrite(mutation.computed));
        }
        await connect(staff, 'staff-live', 40_000);
        await connect(f.owner, 'first', 10_000);
        const view = async () => {
            const result = service.read(lobby, actor(staff));
            // The test runtime's inbox has no background reader. Drive pending authoritative tier settlement.
            await vi.waitFor(async () => {
                await queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
                expect(await Promise.race([result.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 5))])).toBe(true);
            });
            return result;
        };
        const courts = (await service.readOrganizer(lobby, actor(f.owner))).courts;
        f.nowEpochMs += 500;
        await authSessions.deleteSession(f.owner);
        // Revoking the login does not prove that the organizer left at its preceding heartbeat.
        expect((await view())?.recoveryClaim).toBeUndefined();
        f.nowEpochMs += 9_601;
        const first = (await view())?.recoveryClaim;
        expect(first).toBeTypeOf('string');
        const initialRevision = (await view())!.revision;
        const otherDevice = createTestAuthSession('staff', 'second-staff-device');
        await new AuthSessionRepository(f.runtime).putSession(otherDevice);
        await connect(otherDevice, 'second-staff-visit', 200);
        expect((await view())!.revision).toBeGreaterThan(initialRevision);
        const duringVisit = (await service.read(lobby, actor(otherDevice)))!;
        expect(duringVisit.recoveryClaim).toBe(first);
        f.nowEpochMs += 201;
        expect((await view())!.revision).toBeGreaterThan(duringVisit.revision);
        expect((await service.read(lobby, actor(otherDevice)))?.recoveryClaim).toBeUndefined();
        const returning = createTestAuthSession('owner', 'returning-device');
        await new AuthSessionRepository(f.runtime).putSession(returning);
        await connect(returning, 'returned', 10_000);
        expect((await view())?.recoveryClaim).toBeUndefined();
        expect((await send(staff, { action: 'claim-organizer', lossId: first! })).left).toBeTruthy();
        f.nowEpochMs += 10_101;
        const second = (await view())?.recoveryClaim;
        expect(second).toBeTypeOf('string');
        expect(second).not.toBe(first);
        expect((await send(staff, { action: 'claim-organizer', lossId: first! })).left).toBeTruthy();
        expect((await send(staff, { action: 'claim-organizer', lossId: second! })).left).toBeFalsy();
        expect(await service.readOrganizer(lobby, actor(staff))).toMatchObject({ organizerId: 'staff', courts });
        await expect(service.readOrganizer(lobby, actor(returning))).rejects.toThrow(/organizer/i);
    } finally { queue.inbox.stop(); await f.storage.close(); }
}, 30_000);
