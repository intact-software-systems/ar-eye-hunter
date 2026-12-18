import assert from 'node:assert/strict';
import { tracingChannel, type ChannelListener } from 'node:diagnostics_channel';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) {
    throw new Error('PostgreSQL integration requires DATABASE_URL');
}
const sql = postgres(url, { max: 1 });
try {
    for (const blocked of [false, true]) {
        await sql.begin(async (tx) => {
            const channel = tracingChannel('postgres:query').start;
            let trace: object | undefined;
            const capture: ChannelListener = (event) => {
                if (event && typeof event === 'object') {
                    trace = event;
                }
            };
            channel.subscribe(capture);
            try {
                const pending = tx`select pg_sleep(0.1), 'private-query'`.execute();
                await delay(25);
                assert.ok(trace && 'sent' in trace && typeof trace.sent === 'number');
                assert.ok('firstByte' in trace && trace.firstByte === null);
                // Both callbacks pause equally. Only the synchronous stall prevents
                // Bun from reading the response while Vitest observes the idle backend.
                if (blocked) {
                    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
                }
                else {
                    await delay(400);
                }
                await pending;
            }
            finally {
                channel.unsubscribe(capture);
            }
        });
    }
}
finally {
    await sql.end();
}
