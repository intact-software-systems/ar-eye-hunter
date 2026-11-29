// R21 of plans/active/alm-v1-production-readiness.md, the ruling "A receipt of one", over the stores api-v1's processes
// share: the head, the addressee's confirmation and the terminal receipt are rows another client reads.
import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import { createBridgeBus, readOriginReceipts, receiverAck } from '../../../../shared/services/ws-queue-box-server-receipt-fixture.ts';
import { createReceiptCluster, POLL, type ReceiptCluster } from '../../../integration/postgres/test-support/create-receipt-cluster.ts';
import { createPostgresLiveRoomStores } from './create-postgres-live-room-stores.ts';
import { createLiveNoticeBus } from './live-notice-bus.ts';
import {
    connectLiveRoomSession,
    createLiveRoomInstance,
    LIVE_ROOM_OTHER_SCOPE_SESSION_ID,
    readMessageCopies,
    type LiveRoomInstance
} from './live-room-cluster-fixture.ts';
import { LIVE_ROOM_ORIGIN, LIVE_ROOM_SESSION_IDS, LiveRoom } from './live-room.ts';
import { createRoomLessUnicast } from './room-less-unicast.ts';

const CASE_TIMEOUT_MS = 60_000;

interface PostgresLiveRoomCluster {
    readonly a: LiveRoomInstance;
    readonly b: LiveRoomInstance;
}

describe.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')('a `receiver` unicast that names no room over PostgreSQL', () => {
    it('completes on its addressee\'s ACK counted on the other instance, expecting the addressee alone', async () => {
        // Pins the receipt of one across clients: the head one client wrote, the count another wrote, the end either ran.
        const run = await createReceiptCluster();
        const msgId = `m-1-${run.runId}`;
        const { a, b } = await startCluster(run);
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        expect((await a.service.acceptIncomingMessage(createSend(msgId, 'r2'), LIVE_ROOM_ORIGIN)).right).toEqual({ kind: 'admitted' });
        await expect.poll(() => readMessageCopies(r2), POLL).toEqual([msgId]);
        expect((await b.service.acceptIncomingMessage(ackOf(msgId, 'r2'), 'r2')).left).toBeUndefined();

        await expect.poll(() => readReceiptLines(origin, msgId), POLL).toEqual(['admitted:r2:', 'complete:r2:r2']);
    }, CASE_TIMEOUT_MS);

    it('refuses the ACK of an addressee authenticated in another workspace, with no head on the reading client', async () => {
        // Pins the scope proof read from the stored admission another client wrote.
        const run = await createReceiptCluster();
        const msgId = `m-1-${run.runId}`;
        const { a, b } = await startCluster(run);
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(b, LIVE_ROOM_OTHER_SCOPE_SESSION_ID, undefined);
        expect((await a.service.acceptIncomingMessage(createSend(msgId, LIVE_ROOM_OTHER_SCOPE_SESSION_ID), LIVE_ROOM_ORIGIN)).right)
            .toEqual({ kind: 'admitted' });
        await expect.poll(() => readReceiptLines(origin, msgId), POLL).toEqual([`admitted:${LIVE_ROOM_OTHER_SCOPE_SESSION_ID}:`]);

        const answer = await b.service.acceptIncomingMessage(ackOf(msgId, LIVE_ROOM_OTHER_SCOPE_SESSION_ID), LIVE_ROOM_OTHER_SCOPE_SESSION_ID);

        expect(answer.left?.code).toBe('unauthorized');
    }, CASE_TIMEOUT_MS);
});

/** Two running instances over the run's database, each on clients of its own, sharing one in-memory notice bus. */
async function startCluster(run: ReceiptCluster): Promise<PostgresLiveRoomCluster> {
    const bus = createLiveNoticeBus();
    const room = new LiveRoom(LIVE_ROOM_SESSION_IDS);
    const bridge = createBridgeBus();
    const start = async (name: 'a' | 'b') => {
        const instance = await createLiveRoomInstance({
            publisherId: `${name}-${run.runId}`,
            nowMs: Date.now,
            stores: await createPostgresLiveRoomStores(run, undefined),
            noticeTransport: bus.createTransport(name),
            bridge,
            room,
            livePublication: true
        });
        instance.engine.start();
        return instance;
    };
    return { a: await start('a'), b: await start('b') };
}

function createSend(msgId: string, toPeerId: string): ALMessage {
    return createRoomLessUnicast({ msgId, nowMs: Date.now(), toPeerId, ack: 'receiver' });
}

function ackOf(msgId: string, recipient: string): ALMessage {
    return receiverAck({ msgId, originPeerId: LIVE_ROOM_ORIGIN, recipient, nowMs: Date.now() });
}

/** Each receipt the origin read, as `phase:expected:confirmed`. */
function readReceiptLines(origin: Parameters<typeof readOriginReceipts>[0][number], msgId: string): readonly string[] {
    return readOriginReceipts([origin], msgId).map(({ receipt }) =>
        `${receipt.phase}:${receipt.expectedRecipientPeerIds.join(',')}:${receipt.confirmedRecipientPeerIds.join(',')}`
    );
}
