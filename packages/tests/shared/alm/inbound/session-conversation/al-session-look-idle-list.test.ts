import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import { createInboundTestStores, INBOUND_TEST_SOURCE, type InboundTestStorage } from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import {
    advanceEngineTo,
    deliveredSeqs,
    ENGINE_TEST_TIMEOUT_MS,
    LIST_ROUND_MS,
    overrideAdmissionStore,
    startPage,
    STORAGES,
    T0
} from './session-look-pages.ts';

const IDLE_MS = 30_000;

// The list is the only cover for a record another lane over the same store wrote and told this lane nothing of: the
// other carrier's lane of the same page, the memory pair's lanes, and a second tab that owns the work as well, where the
// Locks API is missing or its request failed. So an idle lane still lists every round; this pins what that costs.
describe('an idle page, with no copy arriving and no gap open', { timeout: ENGINE_TEST_TIMEOUT_MS }, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(T0);
    });

    it.each(STORAGES)('on %s, lists its conversations once a round, and at its first probe', async (storage) => {
        const listedAtMs: number[] = [];
        const page = await startPage({
            name: `idle-list-${storage}`,
            storage,
            stores: createCountedStores(storage, listedAtMs)
        });
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);
        await advanceEngineTo(LIST_ROUND_MS);
        expect(deliveredSeqs(page)).toEqual([1]);
        const listedBeforeIdle = listedAtMs.length;

        await advanceEngineTo(LIST_ROUND_MS + IDLE_MS);

        const idleLists = listedAtMs.slice(listedBeforeIdle);
        expect(idleLists.length).toBe(IDLE_MS / LIST_ROUND_MS);
        expect(idleLists.every((atMs, index) => index === 0 || atMs - idleLists[index - 1]! >= LIST_ROUND_MS)).toBe(true);
    });
});

function createCountedStores(storage: InboundTestStorage, listedAtMs: number[]) {
    const stores = createInboundTestStores({
        namespace: `idle-list-${storage}`,
        storage,
        observer: createPassThroughIndexedDbOperationObserver()
    });
    return overrideAdmissionStore(stores, {
        listConversations: async (list, nowMs) => {
            listedAtMs.push(nowMs - T0);
            return await list(nowMs);
        }
    });
}
