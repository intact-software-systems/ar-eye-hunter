import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { AL_WORK_CLAIM_HOLD_CEILING_MS } from '@shared/alm/work/al-work-claim-leases.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestBackendStores,
    createInboundTestMessage,
    createInboundTestRuntime,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow
} from '../inbound-runtime-test-fixture.ts';

/** Longer than the hold ceiling, so every claim of the batch lapses while the held dispatch runs. */
const HELD_DISPATCH_MS = AL_WORK_CLAIM_HOLD_CEILING_MS + 10_000;

/** Outlives the held batch and the lease after it, so the row claimed again is still deliverable. */
const MESSAGE_TTL_MS = 300_000;

beforeEach(() => {
    onTestFinished(() => {
        vi.useRealTimers();
    });
    // The fixture's storage turns run on real immediates.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});

/**
 * The inbound lane runs on the same work loop as the outbound one: a claim completed early in a batch is released only
 * at the batch's end, and lapses at the hold ceiling. An unordered message's `dispatch-local` reads `ready` on every run,
 * so a row claimed again hands its message to the app again.
 */
describe('inbound batch held past the work loop hold ceiling', () => {
    it.each<[string, ALDurabilityAlgo]>([
        ['durable', 'local-inbox'],
        ['volatile', 'volatile']
    ])('hands an unordered message its batch already dispatched to the app once (%s lane)', async (lane, durability) => {
        const { stores } = createInboundTestBackendStores({
            namespace: `hold-ceiling-${lane}`,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const volatileStores = createVolatileALInboundRuntimeStores({ namespace: `hold-ceiling-${lane}-volatile` }, undefined);
        const [opener, first, held] = ['opener', 'first', 'held'].map((name) =>
            createInboundTestMessage({ msgId: `${lane}-${name}`, durability, ttlMs: MESSAGE_TTL_MS })
        );
        // The opener's batch is held until both rows are written, so the batch after it claims them together.
        const openerHeld = Promise.withResolvers<void>();
        let heldOnce = false;
        onTestFinished(() => openerHeld.resolve());
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            stores,
            volatileStores,
            effectWorkerId: `al-inbound:hold-ceiling-${lane}`,
            gateDispatch: async (message) => {
                if (message.id.msgId === opener.id.msgId) {
                    await openerHeld.promise;
                }
                if (!heldOnce && message.id.msgId === held.id.msgId) {
                    heldOnce = true;
                    await new Promise((resolve) => setTimeout(resolve, HELD_DISPATCH_MS));
                }
            }
        });
        await fixture.runtime.ready();
        const laneStores = durability === 'volatile' ? volatileStores : stores;
        const opening = fixture.runtime.admitIncomingMessage(opener, INBOUND_TEST_SOURCE);
        await vi.waitFor(() => expect(fixture.appHandOvers.isHanded(opener.id)).toBe(true));
        for (const message of [first, held]) {
            expect((await fixture.runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE)).right).toEqual({ kind: 'admitted' });
        }
        openerHeld.resolve();
        expect((await opening).right).toEqual({ kind: 'admitted' });

        const batch = runInboundWorkDueNow({ ...fixture, stores: laneStores });
        await vi.advanceTimersByTimeAsync(HELD_DISPATCH_MS + 1_000);
        await batch;
        await vi.advanceTimersByTimeAsync(AL_INBOUND_WORK_LEASE_MS + 1_000);
        await runInboundWorkDueNow({ ...fixture, stores: laneStores });

        const sharedBatch = fixture.diagnostics.find((event) => event.kind === 'effect-drain' && event.claimedEffectIds?.length === 2);
        expect(sharedBatch, 'first and held ran in one batch').toBeDefined();
        const handedCount = (msgId: string) => fixture.deliveredMessages.filter((message) => message.id.msgId === msgId).length;
        // The held claim outlives the ceiling inside its own run: it is handed over again, as D1117 accepted for a
        // handler slower than the ceiling. The defect is the claim that finished early.
        expect({ first: handedCount(first.id.msgId), held: handedCount(held.id.msgId) }).toEqual({ first: 1, held: 2 });
    });
});
