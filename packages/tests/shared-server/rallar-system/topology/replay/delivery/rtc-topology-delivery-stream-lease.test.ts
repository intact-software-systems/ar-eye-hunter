import { describe, expect, it } from 'vitest';

import { readRtcTopologyDeliveryStreamLeases } from '@shared-server/rallar-system/topology/replay/postgres/read-rtc-topology-delivery-stream-leases.ts';
import { createApiV1SchemaPGliteSql, initApiV1SchemaPGliteTemplate } from '../../../../../api-v1/create-api-v1-schema-pglite-sql.ts';
import { createLifecycleSql } from '../../../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { describeRtcTopologyDeliveryStreamLeaseContract } from './test-support/rtc-topology-delivery-stream-lease-contract.ts';
import { describeRtcTopologyDeliveryStreamRetirementContract } from './test-support/rtc-topology-delivery-stream-retirement-contract.ts';

describe('RTC topology delivery stream lease on PGlite', () => {
    initApiV1SchemaPGliteTemplate();

    const store = {
        test: it,
        openStore: async () => {
            const sql = await createApiV1SchemaPGliteSql();
            return { sql, close: async () => await sql.close() };
        }
    };

    describeRtcTopologyDeliveryStreamLeaseContract(store);
    describeRtcTopologyDeliveryStreamRetirementContract(store);

    it('refuses a batch with an id that is not a UUID before any statement runs', async () => {
        let statementCount = 0;
        const sql = createLifecycleSql(async () => {
            statementCount += 1;
            return [];
        }, async () => {});

        await expect(readRtcTopologyDeliveryStreamLeases(sql, [crypto.randomUUID(), 'not-a-uuid'], 1_000)).rejects
            .toThrow(TypeError);
        expect(statementCount).toBe(0);
    });
});
