import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';
import { ALStorageHealth } from '@shared/alm/storage/al-storage-health.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import { createInboundTestStores } from '../../inbound-runtime-test-fixture.ts';
import {
    advanceEngineTo,
    ENGINE_TEST_TIMEOUT_MS,
    LIST_ROUND_MS,
    overrideAdmissionStore,
    OWNED_BESIDE_ANOTHER_TAB,
    startPage,
    STORAGES,
    T0
} from './session-look-pages.ts';

/** Long enough for several engine rounds after the list, each of which could state it again. */
const IDLE_MS = 5_000;

// A lane that never runs work states the end of its start-up list, so a caller can wait for its first reads to be over:
// in the conformance lane a page opens a window that must see no read of the store only after both its lanes did.
describe('an idle session lane', { timeout: ENGINE_TEST_TIMEOUT_MS }, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(T0);
    });

    it.each(STORAGES)('on %s, states once that its first list ended, never while the list is read', async (storage) => {
        const events: ALStorageEvent[] = [];
        const statedWhileListing: number[] = [];
        const stores = overrideAdmissionStore(
            createInboundTestStores({
                namespace: `listed-${storage}`,
                storage,
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            {
                listConversations: async (read, nowMs) => {
                    statedWhileListing.push(toListedEvents(events).length);
                    const listed = await read(nowMs);
                    statedWhileListing.push(toListedEvents(events).length);
                    return listed;
                }
            }
        );
        const storageHealth = new ALStorageHealth({ storeId: 'session-inbound', storage: (event) => events.push(event) });
        await startPage({ name: `listed-${storage}`, storage, stores: { ...stores, storageHealth } });

        await advanceEngineTo(LIST_ROUND_MS + IDLE_MS);

        expect(statedWhileListing).toEqual([0, 0]);
        expect(toListedEvents(events)).toEqual([{ kind: 'conversations-listed', storeId: 'session-inbound/ws' }]);
    });

    it.each(STORAGES)('on %s, states it once though it lists every round beside another tab', async (storage) => {
        const events: ALStorageEvent[] = [];
        let lists = 0;
        const stores = overrideAdmissionStore(
            createInboundTestStores({
                namespace: `listed-every-round-${storage}`,
                storage,
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            {
                listConversations: async (read, nowMs) => {
                    lists += 1;
                    return read(nowMs);
                }
            }
        );
        const storageHealth = new ALStorageHealth({ storeId: 'session-inbound', storage: (event) => events.push(event) });
        await startPage({
            name: `listed-every-round-${storage}`,
            storage,
            stores: { ...stores, storageHealth },
            durableWorkOwnership: OWNED_BESIDE_ANOTHER_TAB
        });

        await advanceEngineTo(LIST_ROUND_MS + IDLE_MS);

        expect(lists).toBeGreaterThanOrEqual(3);
        expect(toListedEvents(events)).toEqual([{ kind: 'conversations-listed', storeId: 'session-inbound/ws' }]);
    });
});

function toListedEvents(events: readonly ALStorageEvent[]): readonly ALStorageEvent[] {
    return events.filter((event) => event.kind === 'conversations-listed');
}
