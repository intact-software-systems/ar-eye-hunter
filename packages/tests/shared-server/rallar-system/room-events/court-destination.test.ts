import { PSqlAppDataRepository } from '@shared-server/app-data/postgres/p-sql-app-data-repository.ts';
import { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import { computeTemporaryGameDeadline } from '@shared-server/game/temporary-game-deadline.ts';
import { TemporaryGameService } from '@shared-server/game/temporary-game.ts';
import { writeAppOutboxInserts } from '@shared-server/rallar-system/app-outbox/app-outbox-insert.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toEventCourtGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { readOrganizerRecovery } from '@shared-server/rallar-system/room-events/organizer-recovery/read-organizer-recovery.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { changeRoomEvent, createRoomEvent } from '@shared/api/room-events/room-event.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import { expect, it } from 'vitest';
import { createSqlServerAppInbox } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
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

async function launchCourt(f: RetentionDatabaseFixture) {
    await seedRetentionRoom(f);
    const lobby = RETENTION_REF;
    const nowEpochMs = f.nowEpochMs;
    const room = { applicationId: 'cards', workspaceId: 'cards-space', groupId: 'hand' };
    const create = {
        action: 'create',
        organizerRecovery: { graceMs: 100, tierWindowMs: 200 },
        courts: [{ groupId: 'court', capacity: 4, activity: 'hearts' }],
        emptyReturnWindowMs: 30_000,
        closesAt: nowEpochMs + 90000
    } as const;
    const base = createRoomEvent({ lobby, organizerId: 'owner', command: create, nowEpochMs });
    await commitEventChange(f, { before: null, after: base, command: create });
    const principalId = 'owner';
    const propose = { action: 'propose', players: [principalId], partyId: 'one', activity: 'hearts' } as const;
    const offered = changeRoomEvent({ event: base, principalId, command: propose, nowEpochMs });
    await commitEventChange(f, { before: base, after: offered, command: propose });
    const claim = { action: 'claim', groupId: 'court', partyId: 'one', occurrence: 1, offerRevision: 2 } as const;
    const claimed = changeRoomEvent({ event: offered, principalId, command: claim, nowEpochMs });
    await commitEventChange(f, { before: offered, after: claimed, command: claim });
    const destination = { lobby, room, matchId: 'hand', courtId: 'court', occurrence: 1, activity: 'hearts', returnUrl: 'https://table.test/' };
    const clientId = 'guest-' + '1'.repeat(64);
    const grant = {
        principalId,
        partyId: 'one',
        offerRevision: 2,
        clientId,
        issuerSessionId: 'issuer',
        digest: 'b'.repeat(64),
        expiresAtEpochMs: nowEpochMs + 10000,
        sessionId: null
    };
    const launched = { ...claimed, revision: 4, destinations: [{ destination, grants: [grant] }] };
    const command = { action: 'settle' } as const;
    await commitEventChange(f, { before: claimed, after: launched, command });
    return { room, destination, principalId, clientId, grant, launched, command, nowEpochMs };
}

async function connectPlayer(f: RetentionDatabaseFixture, room: GroupRef) {
    const { nowEpochMs, owner: { clientId, sessionId } } = f;
    const presence = await prepareMutation(
        f,
        mutationDescriptor({
            scope: room,
            groupId: room.groupId,
            operation: 'connectPresence',
            sessionId,
            request: {
                principalId: clientId,
                actorPrincipalId: clientId,
                requestId: 'generation',
                generationId: 'generation',
                connectionGenerationId: 'generation',
                publicationKey: null,
                connectedAtEpochMs: nowEpochMs,
                lastHeartbeatAtEpochMs: nowEpochMs,
                expiresAtEpochMs: nowEpochMs + 60_000
            }
        })
    );
    await commitMutation(f, requireMutationWrite(presence.computed));
}

it('issues an isolated player transport once and revokes the destination on rotation', async () => {
    const f = await createRetentionDatabaseFixture();
    try {
        const { room, destination, principalId, clientId, grant, launched, command, nowEpochMs } = await launchCourt(f);
        const snapshot = await f.repository.readSnapshot(room);
        expect(snapshot?.group.eventRoom?.destination).toEqual(destination);
        expect(snapshot?.group.ownerPrincipalId).not.toBe(principalId);
        const { sessionId, accessToken } = await toEventCourtGuestCredential(room, clientId, '3'.repeat(64));
        const active = { ...launched, revision: 5, destinations: [{ destination, grants: [{ ...grant, sessionId }] }] };
        await commitEventChange(f, {
            before: launched,
            after: active,
            command,
            actor: { principalId: clientId, sessionId },
            actorGuestLease: { admittedAtEpochMs: nowEpochMs, expiresAtEpochMs: nowEpochMs + ROOM_GUEST_LIFETIME_MS },
            guestTransport: { sessionId, accessTokenDigest: await hashAuthSecret(accessToken) }
        });
        const current = await f.repository.readSnapshot(room);
        if (!current) {
            throw new Error('Missing destination');
        }
        expect(current.members.find((m) => m.principalId === clientId)).toMatchObject({ role: 'member', guestLease: { courtSessionId: sessionId } });
        expect(await f.repository.readCourtDestinationAccess(current.group, nowEpochMs, { sessionId, clientId })).toBeTruthy();
        expect(await f.repository.readCourtDestinationAccess(current.group, nowEpochMs, { sessionId, clientId: 'wrong' })).toBeNull();
        expect(await f.repository.readCourtDestinationAccess(current.group, nowEpochMs, { sessionId: 'other', clientId })).toBeNull();
        const owner = {
            clientId,
            sessionId,
            accessToken,
            guestRoom: room,
            username: clientId,
            issuedAtEpochMs: nowEpochMs,
            expiresAtEpochMs: nowEpochMs + ROOM_GUEST_LIFETIME_MS
        };
        await connectPlayer({ ...f, owner }, room);
        const recovery = await readOrganizerRecovery({
            event: active,
            policy: active.organizerRecovery!,
            permitted: new Set(['owner']),
            now: nowEpochMs + 200,
            groups: f.repository,
            authSessions: new AuthSessionPersistence(f.runtime)
        });
        expect(recovery.loss).toBeNull();
        const release = { action: 'release', abandon: true, groupId: 'court', occurrence: 1, requeue: false } as const;
        const rotated = changeRoomEvent({ event: active, command: release, principalId, nowEpochMs });
        await commitEventChange(f, { before: active, after: rotated, command: release });
        expect(await f.repository.readCourtDestinationAccess(current.group, nowEpochMs, { sessionId, clientId })).toBeNull();
        expect((await f.repository.readSnapshot(room))?.group.status).toBe('archived');
    }
    finally {
        await f.storage.close();
    }
});

it('retries across the initial return window and closes only the current live court deadline', async () => {
    const f = await createRetentionDatabaseFixture();
    try {
        const { room, destination, launched, principalId, nowEpochMs } = await launchCourt(f);
        const { applicationId, workspaceId, groupId } = room;
        const database = f.storage.sql;
        const now = () => f.nowEpochMs;
        const { inbox, reader, outbox } = createSqlServerAppInbox({ database, nowEpochMs: now });
        const binding = { applicationId, workspaceId, namespace: 'cards', storeName: 'game' };
        const saves = new PSqlAppDataRepository(database);
        const key = { namespace: binding.namespace, storeName: binding.storeName, key: groupId };
        const firstWindow = launched.createdAt + launched.emptyReturnWindowMs;
        const data = new RoomOwnedAppData({
            async findEntry(key) {
                const entry = await saves.findEntry(key);
                if (f.nowEpochMs === firstWindow - 1) {
                    f.nowEpochMs = firstWindow;
                }
                return entry;
            }
        }, [binding]);
        const service = new TemporaryGameService<string>({
            binding,
            decode: (value) => {
                if (typeof value !== 'string') {
                    throw new TypeError('Missing game');
                }
                return value;
            },
            materialize: () => null,
            compute: () => Either.ofLeft('No turns'),
            view: () => ({}),
            publication: () => ({ matchId: 'hand', started: nowEpochMs, sessionIds: [], view: {} }),
            clock: {
                deadline: (occurrence) => ({ groupId, occurrence, due: nowEpochMs }),
                close: (state, snapshot) => snapshot.group.eventRoom?.destination?.occurrence === Number(state) ? 'closed' : null
            }
        }, { appInbox: inbox, groups: f.repository, outbox, data, now });
        inbox.start();
        const deliver = async (occurrence: string, due: number) => {
            const signal = computeTemporaryGameDeadline({ applicationId, traceId: 'clock', now: nowEpochMs - 100, deadline: { groupId, occurrence, due } });
            await database.begin((transaction) => writeAppOutboxInserts(transaction, [signal]));
            await outbox.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            const onlyNew = { NEW: true, RETRY: false, FAIRNESS: false, TIMEOUT: false, FINALIZATION: false };
            expect(await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0), onlyNew)).toBe(1);
            return saves.findEntry(key);
        };
        const initial = { ...key, schemaVersion: 1, expireAtTimestamp: launched.closesAt, value: String(destination.occurrence) };
        await saves.upsert(initial);
        expect(await service.readPublication(room)).toBeNull();
        expect(await deliver('1', nowEpochMs - 1)).toMatchObject({ value: '1', revision: 0 });
        expect(await deliver('stale', nowEpochMs)).toMatchObject({ value: '1', revision: 0 });

        await connectPlayer(f, RETENTION_REF);
        f.nowEpochMs = firstWindow - 1;
        expect(await deliver('1', nowEpochMs)).toMatchObject({ value: '1', revision: 0 });
        f.nowEpochMs += 1000;
        await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        expect(await saves.findEntry(key)).toMatchObject({ value: 'closed', revision: 1 });

        await saves.upsert({ ...initial, value: '2' });
        expect(await deliver('2', nowEpochMs)).toMatchObject({ value: '2', revision: 2 });
        const release = { action: 'release', abandon: true, groupId: 'court', occurrence: 1, requeue: false } as const;
        const rotated = changeRoomEvent({ event: launched, command: release, principalId, nowEpochMs });
        await commitEventChange(f, { before: launched, after: rotated, command: release });
        await saves.upsert({ ...initial, value: '01' });
        expect(await deliver('01', nowEpochMs)).toMatchObject({ value: '01', revision: 3 });
    }
    finally {
        await f.storage.close();
    }
}, 30000);
