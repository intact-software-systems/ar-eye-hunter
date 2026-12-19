import { describe, expect, it, onTestFinished } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_WORK_CLAIM_HOLD_CEILING_MS } from '@shared/alm/work/al-work-claim-leases.ts';

import '../../setup-browser-indexeddb.ts';
import { runTabsUntil } from '../../shared/alm/inbound/session-conversation/holding-pages.ts';
import { admit, createNoticePage, runUntil, useNoticePageClock } from '../../shared/alm/inbound/session-conversation/notice-pages.ts';
import { createSubscriptionsFixture } from './browser-rallar-message-subscriptions-fixture.ts';

useNoticePageClock();

// The tab hands 2 at 0 s and its listener runs on. The tab connects again: the old connection's lane is disposed, and
// disposal waits for the handler, renewing its claim up to the hold ceiling (D1117, ruling 8). The new lane then
// recovers 2 and hands it again. Each lane hands its copies to the tab's real `rallar.messages` gate, whose second
// hand-over of 2 waits for the first.
describe('a tab whose recovered claim hands again a message its listener still runs', () => {
    it('hands the message after it only once that listener returns', async () => {
        const tab = createSubscriptionsFixture();
        const heard: string[] = [];
        const handed: string[] = [];
        const held = Promise.withResolvers<void>();
        tab.subscriptions.subscribe('ws', 'chat.message.v1', async (message) => {
            const seq = message.raw.ordering!.seq!;
            heard.push(`${seq}`);
            if (seq === 2) {
                await held.promise;
                heard.push('handled 2');
            }
        });
        const handTo = (page: string) => async (msg: ALMessage) => {
            handed.push(`${page} ${msg.ordering!.seq!}`);
            await tab.deliver(msg);
        };
        const first = createNoticePage('recovered-hand-over', 'memory', { receive: handTo('first') });
        await admit(first.page, { seq: 1, priorSeq: 0 });
        await runUntil(first.page, 0);
        await admit(first.page, { seq: 2, priorSeq: 1, ttlMs: LIFETIME_MS });
        await admit(first.page, { seq: 3, priorSeq: 2, ttlMs: LIFETIME_MS });
        await runUntil(first.page, 0);
        const disposed = first.page.runtime.dispose();
        const again = createNoticePage('recovered-hand-over-again', 'memory', {
            connectionOf: first,
            receive: handTo('again')
        });
        // Registered after the pages, so it runs before their disposals, which wait for the listener: a failed case ends.
        onTestFinished(() => held.resolve());
        // Nothing is handed before the first lane's claim on 2 lapses at the hold ceiling: the tab runs a second apart
        // until a second before it, then a quarter second apart.
        await runTabsUntil([again.page], AL_WORK_CLAIM_HOLD_CEILING_MS - 1_000, 1_000);
        await runTabsUntil([again.page], AL_WORK_CLAIM_HOLD_CEILING_MS + 2_000);
        expect(handed).toEqual(['first 1', 'first 2', 'again 2']);
        held.resolve();
        await disposed;
        await runTabsUntil([again.page], AL_WORK_CLAIM_HOLD_CEILING_MS + 4_000);

        expect(heard).toEqual(['1', '2', 'handled 2', '3']);
        expect(handed).toEqual(['first 1', 'first 2', 'again 2', 'again 3']);
    });
});

/** Long enough that 2 and 3 are still deliverable once the claim on 2 lapses at the hold ceiling. */
const LIFETIME_MS = 2 * AL_WORK_CLAIM_HOLD_CEILING_MS;
