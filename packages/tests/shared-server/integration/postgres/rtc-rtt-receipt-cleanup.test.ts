import { RTC_RTT_MUTATION_RETENTION_MS } from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-persistence-validation-primitives.ts';
import { cleanupExpiredRtcRttReceipts } from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-receipt-cleanup.ts';
import { RtcRttRepository } from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-repository.ts';
import { RTC_RTT_RECEIPTS_NAMESPACE } from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-runtime-namespaces.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { describe, expect, it } from 'vitest';

import { createTestRtcRttReceipt } from '../../rallar-system/rtc-rtt/persistence/create-test-rtc-rtt-receipt.ts';
import { createRuntimeStatePostgresSql } from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';

const postgresIt = process.env['RALLAR_POSTGRES_INTEGRATION'] === '1' ? it : it.skip;
/** So early that no receipt dated today has expired by it. */
const NOW_EPOCH_MS = RTC_RTT_MUTATION_RETENTION_MS + 1_000;
const UNDATED_EPOCH_MS = Date.parse('9999-12-31T23:59:59.999Z');

describe('Postgres RTC RTT receipt cleanup', () => {
    postgresIt('removes the expired receipts and keeps the live, the undated and the unreadable', async () => {
        const sql = await createRuntimeStatePostgresSql(requireDatabaseUrl());
        const runtime = new PSqlRuntimeStateRepository(sql);
        const repository = new RtcRttRepository(runtime, { now: () => NOW_EPOCH_MS });
        const [longExpired, justExpired, live] = [1, 1_000, 1_001].map((acceptedAtEpochMs) =>
            createTestRtcRttReceipt({ acceptedAtEpochMs, measurementVersion: acceptedAtEpochMs })
        );
        const unreadableId = `unreadable-${crypto.randomUUID()}`;
        const undatedId = `undated-${crypto.randomUUID()}`;
        const keys = [longExpired.receiptId, justExpired.receiptId, live.receiptId, unreadableId, undatedId];
        const write = async (key: string, value: object, expireAtTimestamp: number): Promise<void> =>
            await runtime.upsert({
                namespace: RTC_RTT_RECEIPTS_NAMESPACE,
                key,
                value: JSON.stringify(value),
                expireAtTimestamp
            });

        try {
            for (const receipt of [longExpired, justExpired, live]) {
                await write(receipt.receiptId, receipt, receipt.acceptedAtEpochMs + RTC_RTT_MUTATION_RETENTION_MS);
            }
            await write(unreadableId, {}, 1);
            await write(undatedId, {}, UNDATED_EPOCH_MS);

            await expect(cleanupExpiredRtcRttReceipts(repository)).rejects.toMatchObject({
                removedCount: 2,
                failures: [{ familyId: unreadableId }]
            });
            const kept = await runtime.findEntriesByKeys(RTC_RTT_RECEIPTS_NAMESPACE, keys);
            expect(kept.map((entry) => entry.key).toSorted()).toEqual(
                [live.receiptId, undatedId, unreadableId].toSorted()
            );
        }
        finally {
            await sql`
                delete from runtime_state_store
                where store_namespace = ${RTC_RTT_RECEIPTS_NAMESPACE} and store_key = any(${keys}::text[])
            `;
            await sql.end();
        }
    });
});

function requireDatabaseUrl(): string {
    const databaseUrl = process.env['DATABASE_URL'];
    if (!databaseUrl) {
        throw new Error('DATABASE_URL is required when RALLAR_POSTGRES_INTEGRATION=1');
    }
    return databaseUrl;
}
