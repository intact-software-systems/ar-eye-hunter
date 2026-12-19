import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

import { connectDisposablePostgres } from '../../../../../../apps/rallar-black-box/scripts/postgres-observation/connect-disposable-postgres.ts';
import { PSqlRtcTopologyDeliveryRepository } from '../../../../../shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import { toPSqlSql } from './postgres-sql-adapter.ts';

const reserved = process.env.RALLAR_BLACK_BOX_RENEWAL_RESERVE === '1';
const { sql } = await connectDisposablePostgres('renewal-contention', 2);
const repository = new PSqlRtcTopologyDeliveryRepository(toPSqlSql(sql));
const input = { streamId: crypto.randomUUID(), leaseDurationMs: 30000 };
try {
    assert.equal((await repository.registerStream(input)).status, 'registered');
    assert.equal((await repository.renewStreamLease(input)).status, 'renewed');
    assert.equal(sql.stats.leased, reserved ? 1 : 0);

    const first = await sql.reserve();
    const second = reserved ? undefined : await sql.reserve();
    const ordinary = sql`select 1 as value`.execute();
    const renewal = repository.renewStreamLease(input).then((result) => assert.equal(result.status, 'renewed'));
    try {
        if (reserved) {
            await renewal;
        }
        await delay(0);
        assert.equal(sql.stats.connections, 2);
        assert.equal(sql.stats.leased, 2);
        assert.equal(sql.stats.waiting, reserved ? 1 : 2);
    }
    finally {
        first.release();
        second?.release();
    }
    assert.equal((await ordinary)[0].value, 1);
    if (!reserved) {
        await renewal;
    }
}
finally {
    try {
        await sql`delete from rtc_topology_delivery_stream where stream_id = ${input.streamId}`;
    }
    finally {
        await sql.end();
    }
}
