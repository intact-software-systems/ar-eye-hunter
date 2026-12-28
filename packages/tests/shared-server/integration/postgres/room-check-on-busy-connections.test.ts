import { expect, it, onTestFinished } from 'vitest';

import { RtcSignalRoomCheck } from '@shared-server/rallar-system/communication/rtc-signal-room-check.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { createDefaultApplicationPool } from '../../../../../apps/api-v1/test/db/create-default-application-pool.ts';
import { createGroupSnapshot } from '../../rallar-system/websocket/ws-topic-room-authorizer-fixture.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const CONNECTIONS = 5;
const TRANSACTION_MS = 300;
const READ_MS = 280;
const ROOMS = 20;

postgresIt('every room is read in time while transactions hold all connections but one and each read is slow', async () => {
    const pool = await createDefaultApplicationPool(CONNECTIONS);
    const { database, readDated } = pool;
    let isBusy = true;
    const transactions = Array.from({ length: CONNECTIONS - 1 }, async () => {
        while (isBusy) {
            await database.begin((transaction) => transaction`select pg_sleep(${TRANSACTION_MS / 1000}::float8)`);
        }
    });
    onTestFinished(async () => {
        isBusy = false;
        await Promise.all(transactions);
        await pool.close();
    });
    const check = new RtcSignalRoomCheck({
        readRoom: async (room) => {
            const { sentAtMs } = await readDated((query) => query`select pg_sleep(${READ_MS / 1000}::float8)`);
            const snapshot = createGroupSnapshot({ ...room, sessionIds: ['sender', 'recipient'], snapshotVersion: 1 });
            return { snapshot, currentAtMs: sentAtMs };
        },
        nowEpochMs: Date.now,
        timers: createDefaultElapsedTimers(),
        databaseConnections: CONNECTIONS
    });

    const verdicts = await Promise.all(Array.from({ length: ROOMS }, (_, index) =>
        check.check({
            room: { applicationId: 'busy', workspaceId: 'busy', groupId: `room-${index}` },
            senderSessionId: 'sender',
            recipientSessionId: 'recipient',
            readsStartedBefore: 0,
            expiresAtEpochMs: Date.now() + 30_000
        })));

    expect({ verdicts: new Set(verdicts), late: check.getLateReadCount() }).toEqual({ verdicts: new Set(['members']), late: 0 });
}, 60_000);
