import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow
} from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';

const T0 = Date.UTC(2026, 11, 17, 12);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
});

afterEach(() => {
    vi.useRealTimers();
});

// A page addressed rarely on a long track: its next copy is far along, and its prior is the page's own position.
it.each([10 ** 7, 2 ** 32 + 10, 2 ** 40])('delivers copy %i whose prior is the copy before it', async (farSeq) => {
    const namespace = `session-far-copy-${farSeq}`;
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        effectWorkerId: namespace,
        stores: createInboundTestStores({
            namespace,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        })
    });

    for (const copy of [session({ orderingKey: 'chat', seq: 1, priorSeq: 0 }), session({ orderingKey: 'chat', seq: farSeq, priorSeq: 1 })]) {
        await fixture.runtime.admitIncomingMessage(copy, INBOUND_TEST_SOURCE);
        await runInboundWorkDueNow(fixture);
    }
    fixture.runtime.dispose();

    expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, farSeq]);
});
