import { describe, expect, it, vi } from 'vitest';

import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestBackendStores,
    createInboundTestRuntime,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import { useNoticePageClock } from './notice-pages.ts';
import { STORAGES } from './session-look-pages.ts';

useNoticePageClock();

const COPIES = 20;
const ARRIVAL_GAP_MS = 20;

/** What a stream cost the store: its write and read transactions and the rows the writes set. */
interface StreamCost {
    readonly writes: number;
    readonly reads: number;
    readonly sets: number;
}

interface Stream {
    readonly delivered: readonly number[];
    readonly told: readonly string[];
    readonly cost: StreamCost;
}

/**
 * A session's app takes `COPIES` copies of one conversation in order, each handed on at once, a copy arriving every
 * `ARRIVAL_GAP_MS`, on one lane or a lane for each carrier.
 */
async function runStream(storage: InboundTestStorage, lanes: 1 | 2, ttlMs: number): Promise<Stream> {
    const namespace = `short-lived-stream-${storage}-${lanes}-${ttlMs}`;
    const { backend, stores } = createInboundTestBackendStores({ namespace, storage, observer: createPassThroughIndexedDbOperationObserver() });
    const cost = { writes: 0, reads: 0, sets: 0 };
    const [readWithin, write] = [backend.readWithin.bind(backend), backend.write.bind(backend)];
    vi.spyOn(backend, 'readWithin').mockImplementation((read) => {
        cost.reads += 1;
        return readWithin(read);
    });
    vi.spyOn(backend, 'write').mockImplementation((operation, executionExpiresAtMs) => {
        cost.writes += 1;
        return write((context) => {
            const set = context.set.bind(context);
            vi.spyOn(context, 'set').mockImplementation((key, value, expireAtTimestamp) => {
                cost.sets += 1;
                return set(key, value, expireAtTimestamp);
            });
            return operation(context);
        }, executionExpiresAtMs);
    });
    const delivered: number[] = [];
    const told: string[] = [];
    const tabs = (['ws', 'rtc'] as const).slice(0, lanes).map((carrier) =>
        createInboundTestRuntime({
            stores,
            carrier,
            effectWorkerId: `${namespace}-${carrier}`,
            random: () => 0,
            gateDispatch: async (msg) => {
                delivered.push(msg.ordering!.seq!);
            },
            onOrderingSkip: (skip) => {
                told.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
            }
        })
    );
    for (let seq = 1; seq <= COPIES; seq += 1) {
        const tab = tabs[(seq - 1) % tabs.length]!;
        const source = tab.carrier === 'ws' ? INBOUND_TEST_SOURCE : { kind: 'rtc-peer' as const, peerId: INBOUND_TEST_SENDER_PEER_ID };
        await tab.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq, priorSeq: seq - 1, ttlMs }), source);
        for (const each of tabs) {
            await runInboundWorkDueNow(each);
        }
        vi.setSystemTime(Date.now() + ARRIVAL_GAP_MS);
    }
    tabs.forEach((tab) => tab.runtime.dispose());
    return { delivered, told, cost };
}

describe('a session whose app takes an in-order stream of copies that live 2 s', () => {
    // A session keeps a copy's rows a claim's lease past its lifetime by the writes that store them, so a stream of
    // copies whose lifetimes end inside a claim costs the store nothing more than one of copies that outlive every
    // claim.
    it.each(STORAGES.flatMap((storage) => [1, 2].map((lanes) => ({ storage, lanes: lanes as 1 | 2 }))))(
        'on $storage with $lanes lane(s), delivers every copy at the cost of copies that live a minute',
        async ({ storage, lanes }) => {
            const shortLived = await runStream(storage, lanes, 2_000);
            const longLived = await runStream(storage, lanes, 60_000);

            const inOrder = Array.from({ length: COPIES }, (_, index) => index + 1);
            expect(shortLived.delivered).toEqual(inOrder);
            expect(shortLived.told).toEqual([]);
            expect(longLived.delivered).toEqual(inOrder);
            expect(shortLived.cost).toEqual(longLived.cost);
        }
    );
});
