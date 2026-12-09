import '../../../setup-browser-indexeddb.ts';

import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createInboundTestMessage,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    readInboundTestWorkRows,
    runInboundWorkDueNow,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';

const SUPERSEDENCE_KEY = 'feed-latest';
const TRACK_KEY = toALOrderingTrackKey(createInboundTestMessage({ msgId: 'track', seq: 1 }))!;

const SOURCES: Readonly<Record<ALDeliveryCarrier, ALInboundMessageRuntime.Source>> = {
    ws: INBOUND_TEST_SOURCE,
    rtc: { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID }
};

interface SupersededHoldRuntime {
    readonly fixture: InboundTestRuntime;
    readonly resyncs: readonly ALInboundResyncRequired[];
    admit(msg: ALMessage): Promise<void>;
}

function createRuntime(carrier: ALDeliveryCarrier, storage: InboundTestStorage): SupersededHoldRuntime {
    const name = `inbound-superseded-held-${carrier}-${storage}`;
    const resyncs: ALInboundResyncRequired[] = [];
    const fixture = createInboundTestRuntime({
        carrier,
        stores: createInboundTestStores({ namespace: name, storage, observer: createPassThroughIndexedDbOperationObserver() }),
        effectWorkerId: name,
        onResyncRequired: (resync) => resyncs.push(resync)
    });
    return {
        fixture,
        resyncs,
        admit: async (msg) => {
            expect((await fixture.runtime.admitIncomingMessage(msg, SOURCES[carrier])).right?.kind).toBe('admitted');
        }
    };
}

function toLatestWins(msgId: string, seq: number): ALMessage {
    return createInboundTestMessage({ msgId, seq, supersedenceKey: SUPERSEDENCE_KEY });
}

/** What the receiver handed its application, where its track stands, and how each work row ended. */
async function readOutcome(runtime: SupersededHoldRuntime) {
    const { fixture } = runtime;
    const rows = await readInboundTestWorkRows(fixture.stores);
    return {
        delivered: fixture.deliveredMessages.map((msg) => msg.id.msgId),
        completedThrough: (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER))
            .completedThrough,
        unfinishedRows: rows.filter((row) => row.entry.status !== EntityStatus.COMPLETED)
            .map((row) => ({ kind: row.payload.kind, status: row.entry.status })),
        controlRows: rows.filter((row) => row.payload.kind === 'send-control').length,
        resyncs: runtime.resyncs.length
    };
}

const CASES = [
    { carrier: 'ws', storage: 'memory' },
    { carrier: 'rtc', storage: 'memory' },
    { carrier: 'ws', storage: 'indexeddb' },
    { carrier: 'rtc', storage: 'indexeddb' }
] as const;

/**
 * A newer message of a supersedence key that arrives while an older one of the key is held for a gap deletes the older
 * one's slot (R20 case 1). The track must step past the deleted sequence when the gap closes, so the newer message is
 * delivered in order and nothing asks the sender to resynchronize.
 */
describe('a held message a newer message of its supersedence key replaced', () => {
    it.each(CASES)('delivers the newer message once the gap below both closes ($carrier, $storage)', async ({ carrier, storage }) => {
        const runtime = createRuntime(carrier, storage);
        await runtime.admit(toLatestWins('replaced', 2));
        await runtime.admit(toLatestWins('replacing', 3));
        await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));

        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'replacing'],
            completedThrough: 3,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
    });
});
