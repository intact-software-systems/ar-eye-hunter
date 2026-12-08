import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import { createReopenableOutboundTestStores, type OutboundTimelineStoreKind } from '../outbound-timeline-test-fixture.ts';
import { retrackOutboundTestReceipt } from './retrack-outbound-test-receipt.ts';

const STORES: readonly OutboundTimelineStoreKind[] = ['memory', 'indexeddb'];

describe('the ACK-timeout row of a receipt a dispatch re-tracks', () => {
    it.each(STORES)('is completed when the dispatch moves the deadline, beside the one it writes, over %s', async (kind) => {
        const { stores } = createReopenableOutboundTestStores(kind, 'outbound-retracked-receipt');

        expect(await retrackOutboundTestReceipt(stores.admissionStore, 'moves-deadline')).toEqual({
            replaced: EntityStatus.COMPLETED,
            written: EntityStatus.NEW
        });
    });

    it.each(STORES)('is completed when the dispatch completes the receipt, which writes none, over %s', async (kind) => {
        const { stores } = createReopenableOutboundTestStores(kind, 'outbound-retracked-receipt');

        expect(await retrackOutboundTestReceipt(stores.admissionStore, 'completes-receipt')).toEqual({
            replaced: EntityStatus.COMPLETED,
            written: undefined
        });
    });
});
