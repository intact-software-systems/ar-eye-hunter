import { expect, it } from 'vitest';

import { PSqlAppDataRepository } from '@shared-server/app-data/postgres/p-sql-app-data-repository.ts';
import { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import { computeTemporaryGameDeadline } from '@shared-server/game/temporary-game-deadline.ts';
import { TemporaryGameService } from '@shared-server/game/temporary-game.ts';
import { writeAppOutboxInserts } from '@shared-server/rallar-system/app-outbox/app-outbox-insert.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { createSqlServerAppInbox } from '../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../rallar-system/app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { connectRetentionPlayer } from '../rallar-system/group-state/retention/connect-retention-player.ts';
import {
    createRetentionDatabaseFixture,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from '../rallar-system/group-state/retention/group-retention-database-fixture.ts';

const returnWindowMs = 1000;
const lifetimeMs = 90_000;

/** A private room of guests with one connected player. */
async function openPlayerRoom(f: RetentionDatabaseFixture): Promise<void> {
    await seedRetentionRoom(f);
    await connectRetentionPlayer(f, RETENTION_REF);
    const { group, members } = (await f.repository.readSnapshot(RETENTION_REF))!;
    const expiresAtEpochMs = f.nowEpochMs + lifetimeMs;
    await f.repository.putGroup({ ...group, temporaryPlayerRoom: true, expiresAtEpochMs });
    await f.repository.putMember({
        ...members[0],
        guestLease: { temporaryManager: true, admittedAtEpochMs: f.nowEpochMs, expiresAtEpochMs: f.nowEpochMs + ROOM_GUEST_LIFETIME_MS }
    });
}

it('retries across the initial return window and closes only the current deadline of a room that is still open', async () => {
    const f = await createRetentionDatabaseFixture();
    try {
        await openPlayerRoom(f);
        const { applicationId, workspaceId, groupId } = RETENTION_REF;
        const { nowEpochMs } = f;
        const database = f.storage.sql;
        const now = () => f.nowEpochMs;
        const { inbox, reader, outbox } = createSqlServerAppInbox({ database, nowEpochMs: now });
        const binding = { applicationId, workspaceId, namespace: 'cards', storeName: 'game' };
        const saves = new PSqlAppDataRepository(database);
        const key = { namespace: binding.namespace, storeName: binding.storeName, key: groupId };
        const firstWindow = nowEpochMs + returnWindowMs;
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
            clock: {
                deadline: (occurrence) => ({ groupId, occurrence, due: nowEpochMs }),
                close: (state) => state === 'over' ? null : 'closed'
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
        const initial = { ...key, schemaVersion: 1, expireAtTimestamp: nowEpochMs + lifetimeMs, value: 'first' };
        await saves.upsert(initial);
        expect(await deliver('first', nowEpochMs - 1)).toMatchObject({ value: 'first', revision: 0 });
        expect(await deliver('stale', nowEpochMs)).toMatchObject({ value: 'first', revision: 0 });

        f.nowEpochMs = firstWindow - 1;
        expect(await deliver('first', nowEpochMs)).toMatchObject({ value: 'first', revision: 0 });
        f.nowEpochMs += 1000;
        await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        expect(await saves.findEntry(key)).toMatchObject({ value: 'closed', revision: 1 });

        await saves.upsert({ ...initial, value: 'over' });
        expect(await deliver('over', nowEpochMs)).toMatchObject({ value: 'over', revision: 2 });
        await saves.upsert({ ...initial, value: 'second' });
        f.nowEpochMs = nowEpochMs + lifetimeMs;
        expect(await deliver('second', nowEpochMs)).toMatchObject({ value: 'second', revision: 3 });
    }
    finally {
        await f.storage.close();
    }
}, 30000);
