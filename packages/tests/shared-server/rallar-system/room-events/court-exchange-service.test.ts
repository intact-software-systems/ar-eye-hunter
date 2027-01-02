import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toEventCourtGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { EventRoomAccessEffects } from '@shared-server/rallar-system/room-events/group-access/event-room-access-effects.ts';
import type { CourtCommand } from '@shared-server/rallar-system/room-events/launch/command.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { TemporaryEventService } from '@shared-server/rallar-system/room-events/temporary-event-service.ts';
import { changeRoomEvent, createRoomEvent, projectRoomEvent } from '@shared/api/room-events/room-event.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';
import { decodeGuestEventPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { expect, it } from 'vitest';
import { createSqlServerAppInbox } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createRetentionDatabaseFixture, RETENTION_REF as lobby, seedRetentionRoom } from '../group-state/retention/group-retention-database-fixture.ts';
import { commitEventChange } from './commit-event-change.ts';

const origin = 'https://table.example';
const destination = { applicationId: 'cards', workspaceId: 'default' };
const policy: CourtDestinationPolicy = {
    activity: 'solo',
    destination,
    capacity: 2,
    minimumPlayers: 1,
    protocol: 'solo.v1',
    result: { from: 'player-agreement' },
    launchUrl: 'https://cards.example/',
    returnUrl: origin + '/'
};
const config = { serviceId: 'events', handoverWindowMs: 1000, finishedRetentionMs: 3600000, organizerIds: ['owner'] };

it('lets a registered player redeem only their claim and keeps one receipt and a requeued offer through a restart', async () => {
    const f = await createRetentionDatabaseFixture();
    const nowEpochMs = () => f.nowEpochMs;
    const groups = f.repository;
    const authSessions = new AuthSessionPersistence(f.runtime);
    const roomAccess = new EventRoomAccessEffects({ groups, sessions: authSessions, ...config });
    let list: RoomMoveListRecord | null = null;
    const entry = { key: 'solo', value: '', expireAtTimestamp: f.nowEpochMs + 90000, updatedTimestamp: '', revision: 1 };
    const moveLists = { findList: async () => list && { entry, value: list } };
    function start(destinationPolicy: CourtDestinationPolicy) {
        const deployment = decodeGuestEventPolicy({
            workspaceId: lobby.workspaceId,
            courtActivities: ['solo'],
            courtDestinations: [destinationPolicy]
        });
        const queue = createSqlServerAppInbox({ database: f.storage.sql, nowEpochMs });
        const service = new TemporaryEventService({
            groups,
            authSessions,
            roomAccess,
            nowEpochMs,
            runtime: f.runtime,
            appInbox: queue.inbox,
            courtDeployments: { moveLists, policies: { [lobby.applicationId]: deployment } }
        }, config);
        queue.inbox.start();
        const exchange = service.exchange!;
        async function send(command: CourtCommand) {
            const queued = await exchange.operation.enqueue({ command, traceId: crypto.randomUUID() });
            if (queued.left) {
                throw new Error(queued.left.message);
            }
            await queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            return queued.right!.wait();
        }
        return { service, exchange, send, stop: () => queue.inbox.stop() };
    }
    let worker = start(policy);
    try {
        await seedRetentionRoom(f);
        const principalId = 'owner';
        const actor = { lobby, principalId, sessionId: f.owner.sessionId, origin };
        const create = { action: 'create', courts: [{ groupId: 'court', capacity: 2, activity: 'solo' }], closesAt: f.nowEpochMs + 90000 } as const;
        let event = createRoomEvent({ lobby, organizerId: principalId, command: create, nowEpochMs: f.nowEpochMs });
        await commitEventChange(f, { before: null, after: event, command: create });
        const seat = { groupId: 'court', occurrence: 1, partyId: 'one', offerRevision: 2 };
        for (const command of [{ action: 'propose', players: [principalId], partyId: 'one', activity: 'solo' }, { action: 'claim', ...seat }] as const) {
            const after = changeRoomEvent({ event, command, principalId, nowEpochMs: f.nowEpochMs });
            await commitEventChange(f, { before: event, after, command });
            event = after;
        }
        const digest = 'a'.repeat(64);
        const issue = { ...actor, action: 'issue', offer: { ...seat, deadline: null }, digest, requestId: crypto.randomUUID() } as const;
        expect((await worker.send(issue)).right).toEqual({ revision: 4 });
        const { grant, destination: { room, matchId } } = await worker.exchange.current(lobby, digest);
        expect((await groups.findGroup(room))?.eventRoom?.destination).toMatchObject({ matchId, minimumPlayers: policy.minimumPlayers });
        const { clientId, sessionId, accessToken } = await toEventCourtGuestCredential(room, grant.clientId, '1'.repeat(64));
        const redeem = {
            action: 'redeem',
            lobby,
            digest,
            sessionId,
            accessTokenDigest: await hashAuthSecret(accessToken),
            origin: 'https://cards.example',
            requestId: crypto.randomUUID()
        } as const;
        expect((await worker.send(redeem)).right).toEqual({ revision: 5 });
        expect((await worker.send({ ...redeem, requestId: crypto.randomUUID() })).right).toEqual({ revision: 5 });
        const events = new RoomEventRepository(f.runtime);
        const redeemed = (await events.read(lobby))!.value;
        const join = { action: 'propose', players: ['offered'], partyId: 'two', activity: 'solo' } as const;
        const outstanding = changeRoomEvent({ event: redeemed, command: join, principalId: 'offered', nowEpochMs: f.nowEpochMs });
        await commitEventChange(f, { before: redeemed, after: outstanding, command: join });
        expect(projectRoomEvent(outstanding, 'offered').offer).toMatchObject({ groupId: 'court', occurrence: 1 });
        const agreed: RoomMoveListRecord = {
            roomRef: room,
            listId: matchId,
            rulesId: policy.protocol,
            seats: [{ seat: 1, principalId: clientId }],
            openedAtEpochMs: f.nowEpochMs,
            lastNumber: 0,
            listBytes: 0,
            reports: [{ seat: 1, value: { standings: [{ principalId: clientId, rank: 1 }] } }]
        };
        list = agreed;
        const collect = () => worker.send({ ...actor, action: 'collect', groupId: 'court', occurrence: 1, requestId: crypto.randomUUID() });
        expect((await collect()).right).toEqual({ revision: 7 });
        worker.stop();
        worker = start(policy);
        expect((await collect()).right).toEqual({ revision: 7 });
        list = { ...agreed, openedAtEpochMs: f.nowEpochMs + 1 };
        expect((await collect()).left).toBeTruthy();
        const stored = await events.read(lobby);
        expect(projectRoomEvent(stored!.value, 'offered')).toMatchObject({ offer: null, queue: { id: 'two', players: ['offered'] } });
        expect(stored?.value.receipts).toHaveLength(1);
        expect(stored?.value.receipts?.[0]).toMatchObject({ awards: [{ principalId, points: 0 }] });
    }
    finally {
        worker.stop();
        await f.storage.close();
    }
});
