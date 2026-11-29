// The rulings M1 and M2 cited below are the maintainer's rulings on R16 of plans/active/alm-v1-production-readiness.md (a
// room copy missed on the default fan-out, resent by the publishing server from memory); ruling 11 is edge order's, whose
// plan is finished and in Git history: a page holds a later director event for a missing one for 3 s
// (DIRECTOR_OUTPUT_GAP_WAIT_MS in packages/shared-web/browser/director/browser-director-output-channels.ts).
import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import { createBridgeBus, receiverAck } from '../../../../shared/services/ws-queue-box-server-receipt-fixture.ts';
import { createReceiptCluster, POLL, type ReceiptCluster } from '../../../integration/postgres/test-support/create-receipt-cluster.ts';
import type { PostgresStatementLog } from '../../../integration/postgres/test-support/record-postgres-statements.ts';
import { createPostgresLiveRoomStores } from './create-postgres-live-room-stores.ts';
import { createLiveNoticeBus, type LiveNoticeBusState } from './live-notice-bus.ts';
import {
    connectLiveRoomSession,
    createLiveRoomInstance,
    readLiveRoomReceiptLines,
    readMessageCopies,
    settleLiveRoomCluster,
    type LiveRoomInstance
} from './live-room-cluster-fixture.ts';
import { createLiveRoomSend, LIVE_ROOM_ORIGIN, LIVE_ROOM_REF, LIVE_ROOM_SESSION_IDS, LiveRoom } from './live-room.ts';

const LIFETIME_MS = 30_000;
/** The default ACK timeout, which is the interval between resends. */
const ACK_TIMEOUT_MS = 2_000;
/** Edge-order ruling 11: how long a page holds a later event for a missing one, counting on this resend. */
const FIRST_RETRY_WAIT_MS = 3_000;
const CASE_TIMEOUT_MS = 60_000;
/** How long before the first resend's earliest due time, and after its latest, the hand-run settles wait. */
const TICK_MARGIN_MS = 150;

interface PostgresLiveRoomCluster {
    readonly a: LiveRoomInstance;
    readonly b: LiveRoomInstance;
    readonly bus: LiveNoticeBusState;
}

describe.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')('the publishing server resends a missed live-path copy over PostgreSQL', () => {
    it('repairs a copy that a recipient on the other instance lost, within 3 s of the send, and the receipt completes', async () => {
        // Pins the stores across clients: the tick reads the receipt and the stored send another client wrote, and the
        // other instance writes the copy. The wake itself is pinned at the owner's boundary.
        const run = await createReceiptCluster();
        const msgId = `m-1-${run.runId}`;
        const { a, b } = await startPostgresLiveRoomCluster(run, undefined);
        a.engine.start();
        b.engine.start();
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', { msgId, copies: 1 });
        const sentAtMs = Date.now();

        expect((await a.service.acceptIncomingMessage(createReceiptedSend(msgId, sentAtMs), LIVE_ROOM_ORIGIN)).right).toEqual({ kind: 'admitted' });
        await expect.poll(() => readMessageCopies(r2), { ...POLL, interval: 20 }).toEqual([msgId]);
        expect(Date.now() - sentAtMs).toBeLessThan(FIRST_RETRY_WAIT_MS);

        await confirm(a, 'r1', msgId);
        await confirm(b, 'r2', msgId);
        await expect.poll(() => readLiveRoomReceiptLines(origin, msgId), POLL).toEqual(['admitted:', 'complete:r1,r2']);
    }, CASE_TIMEOUT_MS);

    it('delivers a room unicast of 8,000 bytes or more as the key of its stored row, sends its lost copy again, and the receipt completes', async () => {
        // Pins the key's read across clients (R22): instance b reads from PostgreSQL the row instance a's admission wrote,
        // at the first notice and again at the resend.
        const run = await createReceiptCluster();
        const msgId = `m-1-${run.runId}`;
        const cluster = await startPostgresLiveRoomCluster(run, undefined);
        const { a, b } = cluster;
        a.engine.start();
        b.engine.start();
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', { msgId, copies: 1 });
        const send = createReceiptedSend(msgId, Date.now());
        const unicast: ALMessage = {
            ...send,
            targets: { mode: 'unicast', toPeerId: 'r2', groupRef: LIVE_ROOM_REF },
            payload: { ...send.payload, resource: JSON.stringify({ text: 'x'.repeat(9_000) }) }
        };

        expect((await a.service.acceptIncomingMessage(unicast, LIVE_ROOM_ORIGIN)).right).toEqual({ kind: 'admitted' });
        await expect.poll(() => readMessageCopies(r2), { ...POLL, interval: 20 }).toEqual([msgId]);
        expect(cluster.bus.bus.notices.map((notice) => notice.delivery)).toEqual(['inbound-key', 'inbound-key']);

        await confirm(b, 'r2', msgId);
        await expect.poll(() => readLiveRoomReceiptLines(origin, msgId), POLL).toEqual(['admitted:', 'complete:r2']);
    }, CASE_TIMEOUT_MS);

    it('costs one statement on the record\'s client at the tick of a send both recipients confirmed, and publishes no notice', async () => {
        // Pins a tick that pays for more than the ended head's read, or publishes, for a send nobody is owed. Engines are
        // not started and each pass is run by hand: with them running the record's worker reads on the same client, and
        // the count would not be the tick's. Real time passes, not a hand clock: a hand clock runs ahead of PostgreSQL's,
        // and the database then refuses work a pass sees as due, so the passes never go quiet.
        const run = await createReceiptCluster();
        const msgId = `m-1-${run.runId}`;
        const log: PostgresStatementLog = { statements: [], transactions: 0 };
        const cluster = await startPostgresLiveRoomCluster(run, log);
        const { a, b } = cluster;
        const instances = { instances: cluster };
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(a, 'r1', undefined);
        await connectLiveRoomSession(b, 'r2', undefined);
        const sentAtMs = Date.now();
        expect((await a.service.acceptIncomingMessage(createReceiptedSend(msgId, sentAtMs), LIVE_ROOM_ORIGIN)).right).toEqual({ kind: 'admitted' });
        await settleLiveRoomCluster(instances);
        // The publication ran inside that settle: its first resend falls due at or before this time plus one interval.
        const publishedByMs = Date.now();
        await confirm(a, 'r1', msgId);
        await confirm(b, 'r2', msgId);
        // The first resend falls due no sooner than the send plus one interval. Settling just before then drains the
        // record's other work, so the window that follows holds the tick; set-up that ran past it would measure the tick.
        await settleAt(instances, sentAtMs + ACK_TIMEOUT_MS - TICK_MARGIN_MS);
        const [statementsBeforeTick, noticesBeforeTick] = [log.statements.length, cluster.bus.bus.notices.length];
        expect(Date.now(), 'set-up overran the first tick').toBeLessThan(sentAtMs + ACK_TIMEOUT_MS);

        await settleAt(instances, publishedByMs + ACK_TIMEOUT_MS + TICK_MARGIN_MS);

        const tickStatements = log.statements.slice(statementsBeforeTick).map(({ text }) => text.split(' ', 1)[0]);
        expect(tickStatements, JSON.stringify(log.statements.slice(statementsBeforeTick).map(({ text }) => text.slice(0, 90)))).toEqual(['select']);
        expect(cluster.bus.bus.notices.length).toBe(noticesBeforeTick);
    }, CASE_TIMEOUT_MS);
});

/** Two instances over the run's database, each on clients of its own, sharing one in-memory notice bus; a's record is logged. */
async function startPostgresLiveRoomCluster(
    run: ReceiptCluster,
    recordLogOfA: PostgresStatementLog | undefined
): Promise<PostgresLiveRoomCluster> {
    const bus = createLiveNoticeBus();
    const room = new LiveRoom(LIVE_ROOM_SESSION_IDS);
    const bridge = createBridgeBus();
    const start = async (name: 'a' | 'b', recordLog: PostgresStatementLog | undefined) =>
        await createLiveRoomInstance({
            publisherId: `${name}-${run.runId}`,
            nowMs: Date.now,
            stores: await createPostgresLiveRoomStores(run, recordLog),
            noticeTransport: bus.createTransport(name),
            bridge,
            room,
            livePublication: true
        });
    return { a: await start('a', recordLogOfA), b: await start('b', undefined), bus };
}

/** Waits until real time reaches `atMs`, then runs both engines' passes until neither starts work. */
async function settleAt(instances: Parameters<typeof settleLiveRoomCluster>[0], atMs: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, atMs - Date.now())));
    await settleLiveRoomCluster(instances);
}

function createReceiptedSend(msgId: string, sentAtMs: number): ALMessage {
    return createLiveRoomSend({ msgId, nowMs: sentAtMs, lifetimeMs: LIFETIME_MS, ack: 'receiver' });
}

async function confirm(instance: LiveRoomInstance, recipient: string, msgId: string): Promise<void> {
    const ack = receiverAck({ msgId, originPeerId: LIVE_ROOM_ORIGIN, recipient, nowMs: Date.now() });
    expect((await instance.service.acceptIncomingMessage(ack, recipient)).left).toBeUndefined();
}
