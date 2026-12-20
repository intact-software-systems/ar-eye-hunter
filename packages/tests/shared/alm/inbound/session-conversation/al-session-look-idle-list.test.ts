import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import {
    createCountingIndexedDbOperationObserver,
    type CountingIndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import { createObservedVolatileInboundPair } from '../../../multicast/rtc-relay-overlay-fixture.ts';
import {
    createInboundTestMessage,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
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
/** A volatile message every this long while the page is otherwise idle. */
const VOLATILE_EVERY_MS = 500;

/** The store operations a page's durable lanes made: each read, list or commit of its conversations and copies. */
interface CountedStores {
    readonly stores: ALInboundRuntimeStores;
    readonly observer: CountingIndexedDbOperationObserver;
    readonly calls: string[];
}

// A page whose conversations need no look reads nothing of its store: a commit on the store in this page tells every
// lane over it, another tab's commit is announced, and only the first probe lists the records a page before it left.
describe('an idle page, with no ordered conversation at work', { timeout: ENGINE_TEST_TIMEOUT_MS }, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(T0);
    });

    it.each(STORAGES)('on %s, makes no admission store operation past its first probe', async (storage) => {
        const counted = createCountedStores(storage, 'idle');
        const page = await startPage({ name: `idle-list-${storage}`, storage, stores: counted.stores });
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);
        await advanceEngineTo(LIST_ROUND_MS);
        expect(deliveredSeqs(page)).toEqual([1]);
        const before = readCounts(counted);

        await advanceEngineTo(LIST_ROUND_MS + IDLE_MS);

        expect(readCounts(counted)).toEqual(before);
    });

    it.each(STORAGES)('on %s, makes none while it admits and delivers only volatile messages', async (storage) => {
        const counted = createCountedStores(storage, 'volatile');
        const page = await startPage({
            name: `idle-volatile-${storage}`,
            storage,
            stores: counted.stores,
            volatileStores: createObservedVolatileInboundPair(`idle-volatile-${storage}`).stores
        });
        await advanceEngineTo(LIST_ROUND_MS);
        const before = readCounts(counted);

        let sent = 0;
        await advanceEngineTo(LIST_ROUND_MS + IDLE_MS, async (atMs) => {
            if (atMs >= LIST_ROUND_MS + sent * VOLATILE_EVERY_MS) {
                sent += 1;
                const message = createInboundTestMessage({ msgId: `volatile-${sent}` });
                expect((await page.runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE)).right).toEqual({ kind: 'admitted' });
            }
        });

        expect(page.delivered.length).toBeGreaterThanOrEqual(sent - 1);
        expect(sent).toBeGreaterThan(50);
        expect(readCounts(counted)).toEqual(before);
    });
});

function createCountedStores(storage: InboundTestStorage, name: string): CountedStores {
    const observer = createCountingIndexedDbOperationObserver();
    const stores = createInboundTestStores({ namespace: `idle-${name}-${storage}`, storage, observer });
    const calls: string[] = [];
    const counted = overrideAdmissionStore(stores, {
        readOrderingTrack: (read, input) => {
            calls.push('readOrderingTrack');
            return read(input);
        },
        listConversations: (list, nowMs) => {
            calls.push('listConversations');
            return list(nowMs);
        },
        commitConversationStep: (commit, step) => {
            calls.push('commitConversationStep');
            return commit(step);
        },
        commitDeliveryCompletion: (commit, completion) => {
            calls.push('commitDeliveryCompletion');
            return commit(completion);
        },
        commitBundle: (commit, bundle) => {
            calls.push('commitBundle');
            return commit(bundle);
        },
        writeBrokenConversation: (write, trackKey, nowMs) => {
            calls.push('writeBrokenConversation');
            return write(trackKey, nowMs);
        }
    });
    return { stores: counted, observer, calls };
}

function readCounts(counted: CountedStores) {
    return { calls: counted.calls.length, admission: counted.observer.getCounts().byOwner['al-admission'] };
}
