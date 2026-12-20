import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { computeALInboundSlotExpiryMs } from '@shared/alm/inbound/admission/al-inbound-buffered-copy-carriers.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';

import { createInboundTestMessage, INBOUND_TEST_SOURCE, planInboundTestMessage } from '../../inbound-runtime-test-fixture.ts';

const NOW_MS = 1_800_000_000_000;
const RETENTION = normalizeALRuntimeStoreRetention();

function toHeldSlot(msg: ALMessage) {
    return {
        msg,
        plan: planInboundTestMessage(msg, INBOUND_TEST_SOURCE, { nowMs: NOW_MS, copy: 'arriving' }),
        delivery: undefined
    };
}

function createCopy(lifetimeEndMs: number | undefined): ALMessage {
    const msg = createInboundTestMessage({ msgId: 'held', seq: 2 });
    return { ...msg, constraints: lifetimeEndMs === undefined ? {} : { expiresAtMs: lifetimeEndMs } };
}

describe('the end of a held slot\'s write', () => {
    // Every write of a held slot computes its end here: the admission that stores the copy, a later copy of it from
    // another carrier or peer, and the rewrite past a replaced slot. Their owner row is the cap they pass.
    it('keeps a session\'s held slot one claim past its message\'s end', () => {
        const read = { retention: RETENTION, nowMs: NOW_MS, orderingObserver: 'addressed' } as const;

        expect(computeALInboundSlotExpiryMs(read, toHeldSlot(createCopy(NOW_MS + 5_000)), Number.POSITIVE_INFINITY))
            .toBe(NOW_MS + 5_000 + AL_INBOUND_WORK_LEASE_MS);
        expect(computeALInboundSlotExpiryMs(read, toHeldSlot(createCopy(undefined)), Number.POSITIVE_INFINITY))
            .toBe(NOW_MS + RETENTION.bufferedMessageTtlMs + AL_INBOUND_WORK_LEASE_MS);
    });

    it('keeps a rewritten held slot no longer than the owner row its admission wrote', () => {
        const read = { retention: RETENTION, nowMs: NOW_MS, orderingObserver: 'addressed' } as const;

        expect(computeALInboundSlotExpiryMs(read, toHeldSlot(createCopy(NOW_MS + 5_000)), NOW_MS + 6_000))
            .toBe(NOW_MS + 6_000);
    });

    it('keeps the WS server\'s held slot for its message\'s end alone', () => {
        const read = { retention: RETENTION, nowMs: NOW_MS, orderingObserver: 'every-track' } as const;

        expect(computeALInboundSlotExpiryMs(read, toHeldSlot(createCopy(NOW_MS + 5_000)), Number.POSITIVE_INFINITY))
            .toBe(NOW_MS + 5_000);
    });

    it('keeps a slot a delivery row owns for the end that row\'s bundle set', () => {
        const read = { retention: RETENTION, nowMs: NOW_MS, orderingObserver: 'addressed' } as const;
        const owned = { ...toHeldSlot(createCopy(NOW_MS + 5_000)), delivery: { effectId: 'row', untilMs: NOW_MS + 9_000 } };

        expect(computeALInboundSlotExpiryMs(read, owned, Number.POSITIVE_INFINITY)).toBe(NOW_MS + 9_000);
    });
});
