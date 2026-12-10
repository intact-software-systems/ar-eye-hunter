import { describe, expect, it } from 'vitest';

import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import { retrackOutboundTestReceipt } from '../../../shared/alm/outbound/attempt-deadline/retrack-outbound-test-receipt.ts';
import { createPSqlOutboundTestStore } from './create-p-sql-outbound-test-store.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

describe('Postgres: the ACK-timeout row of a receipt a dispatch re-tracks', () => {
    postgresIt('is completed when the dispatch moves the deadline, beside the one it writes', async () => {
        const store = await createPSqlOutboundTestStore('outbound-retracked-receipt');

        expect(await retrackOutboundTestReceipt(store, 'moves-deadline')).toEqual({
            replaced: EntityStatus.COMPLETED,
            written: EntityStatus.NEW
        });
    });

    postgresIt('is completed when the dispatch completes the receipt, which writes none', async () => {
        const store = await createPSqlOutboundTestStore('outbound-retracked-receipt');

        expect(await retrackOutboundTestReceipt(store, 'completes-receipt')).toEqual({
            replaced: EntityStatus.COMPLETED,
            written: undefined
        });
    });
});
