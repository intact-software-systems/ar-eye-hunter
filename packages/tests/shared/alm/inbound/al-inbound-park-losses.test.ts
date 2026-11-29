// A park whose work-row write fails leaves no stored trace, so the counter the runtime was given is the only record.
// No diagnostics sink is composed: the count must not depend on an observer.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestMessage,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    loseInboundWritesFromNowOn,
    readInboundTestWorkRows,
    type InboundTestRuntime
} from '../inbound-runtime-test-fixture.ts';

afterEach(() => {
    vi.restoreAllMocks();
});

const MESSAGE = createInboundTestMessage({ msgId: 'message-1', seq: 1 });

function createRuntime(name: string, parkLosses: ALInboundParkLosses): InboundTestRuntime {
    return createInboundTestRuntime({
        carrier: 'ws',
        stores: createInboundTestStores({
            namespace: `inbound-park-losses-${name}`,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        }),
        effectWorkerId: `al-inbound:park-losses-${name}`,
        observesDiagnostics: false,
        parkLosses
    });
}

describe('the lost parks a runtime counts', () => {
    it('counts a lost park of a message its ingress authority cannot judge yet', async () => {
        const parkLosses = new ALInboundParkLosses();
        const fixture = createRuntime('unjudged', parkLosses);
        const failure = new Error('park write failed');
        vi.spyOn(fixture.stores.workQueue, 'enqueueIfAbsent').mockRejectedValueOnce(failure);

        await expect(fixture.runtime.retainIncomingMessage(MESSAGE, INBOUND_TEST_SOURCE)).rejects.toBe(failure);

        expect(parkLosses.getLostParks()).toBe(1);
        expect(await readInboundTestWorkRows(fixture.stores)).toEqual([]);
    });

    it('counts a lost park of an admitted message whose every write was lost', async () => {
        const parkLosses = new ALInboundParkLosses();
        const fixture = createRuntime('every-write-lost', parkLosses);
        loseInboundWritesFromNowOn(fixture.stores.admissionStore);
        const failure = new Error('park write failed');
        vi.spyOn(fixture.stores.workQueue, 'enqueueIfAbsent').mockRejectedValueOnce(failure);

        await expect(fixture.runtime.admitIncomingMessage(MESSAGE, INBOUND_TEST_SOURCE)).rejects.toBe(failure);

        expect(parkLosses.getLostParks()).toBe(1);
        expect(await readInboundTestWorkRows(fixture.stores)).toEqual([]);
    });

    it('does not count a park whose write is saved', async () => {
        const parkLosses = new ALInboundParkLosses();
        const fixture = createRuntime('saved', parkLosses);

        expect(await fixture.runtime.retainIncomingMessage(MESSAGE, INBOUND_TEST_SOURCE)).toEqual({ kind: 'pending-admission' });

        expect(parkLosses.getLostParks()).toBe(0);
        expect(await readInboundTestWorkRows(fixture.stores)).toHaveLength(1);
    });
});
