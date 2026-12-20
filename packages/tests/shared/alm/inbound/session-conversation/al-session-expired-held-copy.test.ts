import { describe, expect, it } from 'vitest';

import '../../../../setup-browser-indexeddb.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { Either } from '@shared/resilience/Either.ts';
import { INBOUND_TEST_SOURCE } from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import { admit, createNoticePage, runUntil, useNoticePageClock } from './notice-pages.ts';
import { STORAGES } from './session-look-pages.ts';

useNoticePageClock();

// A session keeps a held copy's slot one claim past its lifetime (`computeALInboundSlotExpiryMs`). Past the lifetime the
// copy is only waiting to be told expired: a newer copy of its key does not replace it, as when its slot ended then.
describe('a session holding a copy whose lifetime ended, before its slot ends', () => {
    it.each(STORAGES)('on %s, tells it expired, not replaced, when a newer copy of its key arrives', async (storage) => {
        const { page, heard } = createNoticePage(`expired-held-replace-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, supersedenceKey: 'cursor', ttlMs: 2_000 });
        await runUntil(page, 2_500);
        await admit(page, { seq: 4, priorSeq: 3, supersedenceKey: 'cursor' });
        await runUntil(page, 3_000);
        await admit(page, { seq: 2, priorSeq: 1 });
        await runUntil(page, 5_000);

        expect(heard).toEqual([1, 2, 'held-message-expired 3-3', 4]);
    });

    // Unlike when the slots ended at the lifetime: the copy that closes the gap would release every live slot in one
    // commit, past its bound of effects, so a full buffer refuses it, as it does a buffer of live copies.
    it.each(STORAGES)('on %s, refuses the copy that closes a gap behind a full buffer of such copies', async (storage) => {
        const { page } = createNoticePage(`expired-held-cap-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        for (let seq = 3; seq < 3 + AL_MESSAGE_RESOURCE_LIMITS.bufferedMessages; seq += 1) {
            await admit(page, { seq, priorSeq: seq - 1, ttlMs: 2_000 });
        }
        await runUntil(page, 2_500);

        expect(
            await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 2, priorSeq: 1 }), INBOUND_TEST_SOURCE)
        ).toEqual(Either.ofRight({ kind: 'resync-required' }));
    }, 600_000);
});
