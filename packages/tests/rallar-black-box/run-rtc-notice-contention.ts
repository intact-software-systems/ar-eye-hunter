import assert from 'node:assert/strict';
import { channel, tracingChannel, type ChannelListener } from 'node:diagnostics_channel';
import { setTimeout as delay } from 'node:timers/promises';
import type { Sql } from 'postgres';
import { enableQueueObservation, installQueueObservation } from '../../../apps/rallar-black-box/scripts/postgres-observation/postgres-wait-queue.ts';
import { generationReads, reservedReads, rtcDelivery } from '../../../apps/rallar-black-box/scripts/postgres-observation/rtc-pool-reservation.ts';
import { readRuntimeStateBatch } from '../../shared-server/runtime-state/postgres/read-runtime-state-batch.ts';
import { toPSqlSql } from '../shared-server/integration/postgres/test-support/postgres-sql-adapter.ts';

installQueueObservation();
const { connectDisposablePostgres } = await import('../../../apps/rallar-black-box/scripts/postgres-observation/connect-disposable-postgres.ts');

interface Timing {
    readonly queued: number;
    readonly sent: number;
    readonly reserved: boolean;
}
interface Round {
    readonly readSendMinusReleaseMs: number;
    readonly noticeSendMinusReleaseMs: number;
    readonly readReserved: boolean;
    readonly readPreSendMs: number;
    readonly noticePreSendMs: number;
}

function readGeneration(sql: Sql) {
    return rtcDelivery.run(true, () =>
        readRuntimeStateBatch(toPSqlSql(sql), [
            { selectorId: 'generation', kind: 'key', namespace: 'rtc-isolation', key: 'missing' }
        ]));
}

async function runRound(sql: Sql, topic: string, index: number): Promise<Round> {
    const reads: Timing[] = [];
    const notices: Timing[] = [];
    const events = tracingChannel('postgres:query').asyncEnd;
    const record: ChannelListener = (trace) => {
        if (
            !trace || typeof trace !== 'object' || !('queued' in trace) || typeof trace.queued !== 'number' || !('sent' in trace) ||
            typeof trace.sent !== 'number'
        ) {
            return;
        }
        const timing = { queued: trace.queued, sent: trace.sent, reserved: reservedReads.has(trace) };
        if (generationReads.has(trace)) {
            reads.push(timing);
        }
        if ('query' in trace && typeof trace.query === 'string' && /^select pg_notify\(/i.test(trace.query)) {
            notices.push(timing);
        }
    };
    const pool = channel('postgres:pool');
    const releases: number[] = [];
    const observeRelease: ChannelListener = (event) => {
        if (event && typeof event === 'object' && 'event' in event && event.event === 'release' && 'kind' in event && event.kind === 'transaction') {
            releases.push(performance.now());
        }
    };
    pool.subscribe(observeRelease);
    events.subscribe(record);
    try {
        const payload = String(index);
        // Return both operations inside an object. Awaiting the notification inside
        // this transaction would deadlock the reserved arm.
        const work = await sql.begin(async (transaction) => {
            await transaction`select 1`;
            const read = readGeneration(sql);
            const notice = sql.notify(topic, payload);
            await delay(100);
            return { read, notice };
        });
        const [selection] = await work.read;
        await work.notice;
        assert.equal(selection.selectorId, 'generation');
        assert.equal(reads.length, 1);
        assert.equal(notices.length, 1);
        assert.equal(releases.length, 1);
        const [release] = releases;
        const [read] = reads;
        const [notice] = notices;
        assert.ok(read.queued < release && notice.queued < release);
        return {
            readSendMinusReleaseMs: read.sent - release,
            noticeSendMinusReleaseMs: notice.sent - release,
            readReserved: read.reserved,
            readPreSendMs: read.sent - read.queued,
            noticePreSendMs: notice.sent - notice.queued
        };
    }
    finally {
        events.unsubscribe(record);
        pool.unsubscribe(observeRelease);
    }
}

const arms = [];
for (const reserved of [false, true, true, false]) {
    enableQueueObservation(reserved ? 'generation' : 'shared');
    const { sql } = await connectDisposablePostgres('rtc-notice-contention', 2);
    try {
        const received: string[] = [];
        const channel = 'rtc_probe_' + crypto.randomUUID().replaceAll('-', '');
        await sql.listen(channel, (message) => {
            received.push(message);
        });
        await readGeneration(sql);
        const rounds: Round[] = [];
        for (let index = 0; index < 4; index++) {
            rounds.push(await runRound(sql, channel, index));
        }
        const end = performance.now() + 2000;
        while (received.length < rounds.length && performance.now() < end) {
            await delay(10);
        }
        arms.push({ reserved, received, rounds });
    }
    finally {
        await sql.end();
    }
}
console.log(JSON.stringify(arms));
