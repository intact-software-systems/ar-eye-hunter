import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestRuntime
} from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import { T0 } from './session-look-pages.ts';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
});
afterEach(() => {
    vi.useRealTimers();
});

describe('stated limit: a track-break listener subscribed after the skip was told', () => {
    // Ruled by the maintainer on 2026-12-20, "State it: subscribe first" (#1195 final-review C2, D1120): the tab keeps
    // no told skip to replay and removes a skip told to no listener as told, so an app subscribes before connecting.
    // This pins that stated limit; "Replay to a late listener" or "Hold the notice for a listener" would reverse it.

    it('hears nothing, neither on the same lane nor after a local-inbox reload', async () => {
        const dbName = `late-listener-${crypto.randomUUID()}`;
        // As create-browser-participant-core.ts composes it: the tab's fan-out is the lane's listener.
        const trackBreaks = new SynchronousNotifications<ALInboundOrderingSkip>(() => undefined);
        const told: string[] = [];
        const delivered: number[] = [];
        const open = () =>
            createInboundTestRuntime({
                stores: createInboundTestStores({
                    namespace: 'late-listener',
                    storage: 'indexeddb',
                    observer: createPassThroughIndexedDbOperationObserver(),
                    dbName
                }),
                carrier: 'ws',
                effectWorkerId: `late-listener-${crypto.randomUUID()}`,
                random: () => 0,
                canDispatchMessage: () => true,
                gateDispatch: async (message: ALMessage) => {
                    delivered.push(message.ordering!.seq!);
                },
                onOrderingSkip: (skip) => {
                    told.push(`${skip.reason} ${skip.fromSeq}`);
                    trackBreaks.capture([skip]).publish();
                }
            });
        const runUntil = async (lane: InboundTestRuntime, toMs: number) => {
            for (let atMs = Date.now() - T0; atMs <= toMs; atMs += 250) {
                vi.setSystemTime(T0 + atMs);
                await runInboundWorkDueNow(lane);
            }
        };
        const first = open();
        await first.runtime.admitIncomingMessage(
            session({ orderingKey: 'chat', seq: 3, priorSeq: 1, ttlMs: 1_000, durability: 'local-inbox' }),
            INBOUND_TEST_SOURCE
        );
        await first.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 4, priorSeq: 3, durability: 'local-inbox' }), INBOUND_TEST_SOURCE);
        await runUntil(first, 2_000);
        await first.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 1, priorSeq: 0, durability: 'local-inbox' }), INBOUND_TEST_SOURCE);
        await runUntil(first, 3_000);
        expect(told).toEqual(['held-message-expired 3']);

        const heard: string[] = [];
        trackBreaks.subscribe((skip) => {
            heard.push(`${skip.reason} ${skip.fromSeq}`);
        });
        await runUntil(first, 4_000);
        await first.runtime.dispose();
        const reloaded = open();
        await reloaded.runtime.ready();
        await runUntil(reloaded, 12_000);

        expect({ delivered, told, heard }).toEqual({ delivered: [1, 4], told: ['held-message-expired 3'], heard: [] });
    });
});
