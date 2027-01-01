import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { RoomTurnAlertRepository } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-repository.ts';
import { RoomTurnAlertService } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-service.ts';
import { ROOM_TURN_ALERTS_NAMESPACE } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import type { UpdateGroupRequest } from '@shared/api/state-types.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSqlServerAppInbox } from '../../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import {
    commitMutation,
    commitRetention,
    createRetentionDatabaseFixture,
    prepareMutation,
    prepareRetention,
    requireMutationWrite,
    RETENTION_REF,
    retryMutation,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from '../../group-state/retention/group-retention-database-fixture.ts';
import { storeTurnAlertConsent, toDevice } from './room-turn-alert-fixture.ts';

const ROOM = { ...RETENTION_REF, groupId: 'account-room' };
const scope = { scope: ROOM, groupId: ROOM.groupId };
let world: RetentionDatabaseFixture;
let turnAlerts: RoomTurnAlertRepository;

/** An ordinary room of an account: it has no retention, so nothing ever deletes its rows after it ended. */
beforeEach(async () => {
    world = await createRetentionDatabaseFixture();
    turnAlerts = new RoomTurnAlertRepository(world.runtime);
    await createRoom('create-room');
});
afterEach(async () => await world.storage.close());

async function createRoom(requestId: string): Promise<void> {
    const created = await prepareMutation(
        world,
        mutationDescriptor({
            ...scope,
            operation: 'createGroup',
            request: {
                requestId,
                groupId: ROOM.groupId,
                displayName: 'Account room',
                kind: 'room',
                joinMode: 'open',
                createdByPrincipalId: 'owner',
                actorPrincipalId: 'owner'
            }
        })
    );
    await commitMutation(world, requireMutationWrite(created.computed));
}

async function prepareUpdate(change: UpdateGroupRequest) {
    return await prepareMutation(
        world,
        mutationDescriptor({
            ...scope,
            operation: 'updateGroup',
            request: { requestId: `update-${crypto.randomUUID()}`, actorPrincipalId: 'owner', ...change }
        })
    );
}

async function update(change: UpdateGroupRequest): Promise<void> {
    await commitMutation(world, requireMutationWrite((await prepareUpdate(change)).computed));
}

describe('the turn alerts of every player of a room without retention', () => {
    beforeEach(async () => {
        await storeTurnAlertConsent(world.runtime, ROOM, 'owner');
        await storeTurnAlertConsent(world.runtime, ROOM, 'ben');
        await storeTurnAlertConsent(world.runtime, { ...ROOM, groupId: 'account-room-2' }, 'ben');
    });

    it.each(['archived', 'deleted'] as const)('go in the transaction that makes the room %s, and no other room\'s', async (status) => {
        await update({ status });
        expect((await world.repository.findGroup(ROOM))?.status).toBe(status);
        expect(await turnAlerts.readRoom(ROOM)).toEqual([]);
        expect(await world.runtime.findAllEntries(ROOM_TURN_ALERTS_NAMESPACE)).toHaveLength(1);
    });

    it('go in the transaction that creates a room with the id of one whose purge time passed, and no other room\'s', async () => {
        const group = (await world.repository.findGroup(ROOM))!;
        await world.repository.putGroup({ ...group, purgeAfterEpochMs: Date.now() - 1 });
        expect(await world.repository.findGroup(ROOM)).toBeUndefined();
        expect(await turnAlerts.readRoom(ROOM)).toHaveLength(2);
        await createRoom('create-room-again');
        expect((await world.repository.findGroup(ROOM))?.status).toBe('active');
        expect(await turnAlerts.readRoom(ROOM)).toEqual([]);
        expect(await world.runtime.findAllEntries(ROOM_TURN_ALERTS_NAMESPACE)).toHaveLength(1);
    });

    it('stay, unread, when the room only changes', async () => {
        const readBatch = vi.spyOn(world.runtime, 'readRuntimeStateBatch');
        await update({ displayName: 'Renamed' });
        await update({ status: 'active', displayName: 'Renamed again' });
        expect(JSON.stringify(readBatch.mock.calls)).not.toContain(ROOM_TURN_ALERTS_NAMESPACE);
        expect(await turnAlerts.readRoom(ROOM)).toHaveLength(2);
    });
});

it('deletes the turn alerts of a temporary room when it is archived, not only when it is deleted', async () => {
    await seedRetentionRoom(world);
    await storeTurnAlertConsent(world.runtime, RETENTION_REF, 'owner');
    await commitRetention(world, (await prepareRetention(world, 'observe-empty')).computed);
    world.nowEpochMs += 24 * 60 * 60 * 1_000;
    await commitRetention(world, (await prepareRetention(world, 'archive')).computed);
    expect((await world.repository.findGroup(RETENTION_REF))?.status).toBe('archived');
    expect(await turnAlerts.readRoom(RETENTION_REF)).toEqual([]);
});

describe('an enabling that races with the end of the room', () => {
    beforeEach(async () => {
        const connected = await prepareMutation(
            world,
            mutationDescriptor({
                ...scope,
                operation: 'connectPresence',
                sessionId: 'owner-session',
                request: {
                    requestId: 'connect-owner',
                    generationId: 'generation',
                    connectionGenerationId: 'generation',
                    principalId: 'owner',
                    publicationKey: null,
                    connectedAtEpochMs: world.nowEpochMs,
                    lastHeartbeatAtEpochMs: world.nowEpochMs,
                    expiresAtEpochMs: world.nowEpochMs + 60_000,
                    actorPrincipalId: 'owner'
                }
            })
        );
        await commitMutation(world, requireMutationWrite(connected.computed));
    });

    async function enable() {
        const queue = createSqlServerAppInbox({ database: world.storage.sql, nowEpochMs: Date.now });
        const service = new RoomTurnAlertService({ appInbox: queue.inbox, groups: world.repository, turnAlerts, nowEpochMs: Date.now });
        queue.inbox.start();
        const admitted = await service.change.enqueue({
            command: {
                roomRef: ROOM,
                principalId: 'owner',
                sessionId: 'owner-session',
                requestId: 'turn-alert-request-number-1',
                change: { action: 'enable', subscription: toDevice('owner') }
            },
            traceId: 'enable'
        });
        for (let delivery = 0; delivery < 3; delivery++) {
            await queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        }
        return (await admitted.right!.wait()).right;
    }

    it('stores nothing when the room ended after the enabling had read it', async () => {
        const readRoom = turnAlerts.readRoom.bind(turnAlerts);
        vi.spyOn(turnAlerts, 'readRoom').mockImplementationOnce(async (roomRef) => {
            const stored = await readRoom(roomRef);
            await update({ status: 'archived' });
            return stored;
        });
        expect(await enable()).toEqual({ status: 'refused', code: 'not-present-player' });
        expect(await readRoom(ROOM)).toEqual([]);
    });

    it('is cleaned up when it commits after the ending had read the room', async () => {
        const ending = await prepareUpdate({ status: 'archived' });
        expect(await enable()).toEqual({ status: 'enabled' });
        await expect(commitMutation(world, requireMutationWrite(ending.computed))).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);
        await commitMutation(world, requireMutationWrite(await retryMutation(world, ending.ingress)));
        expect(await turnAlerts.readRoom(ROOM)).toEqual([]);
    });
});
