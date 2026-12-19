import { describe, expect, it, onTestFinished } from 'vitest';

import '../../setup-browser-indexeddb.ts';
import { readLeaseEndMs, runTabsUntil } from '../../shared/alm/inbound/session-conversation/holding-pages.ts';
import { admit, createNoticePage, runUntil, setPageTime, useNoticePageClock } from '../../shared/alm/inbound/session-conversation/notice-pages.ts';
import { createSubscriptionsFixture } from './browser-rallar-message-subscriptions-fixture.ts';

useNoticePageClock();

// The tab hands 2 at 0 s and its listener runs past the claim's lease; the tab, connected again, claims 2 after it.
// Each lane hands its copies to the tab's real `rallar.messages` gate, whose second hand-over of 2 waits for the first.
describe('a tab whose recovered claim hands again a message its listener still runs', () => {
    it('hands the message after it only once that listener returns', async () => {
        const tab = createSubscriptionsFixture();
        const heard: string[] = [];
        const held = Promise.withResolvers<void>();
        onTestFinished(() => held.resolve());
        tab.subscriptions.subscribe('ws', 'chat.message.v1', async (message) => {
            const seq = message.raw.ordering!.seq!;
            heard.push(`${seq}`);
            if (seq === 2) {
                await held.promise;
                heard.push('handled 2');
            }
        });
        const first = createNoticePage('recovered-hand-over', 'memory', { receive: async (msg) => await tab.deliver(msg) });
        await admit(first.page, { seq: 1, priorSeq: 0 });
        await runUntil(first.page, 0);
        await admit(first.page, { seq: 2, priorSeq: 1 });
        await admit(first.page, { seq: 3, priorSeq: 2 });
        await runUntil(first.page, 0);
        const leaseEndMs = await readLeaseEndMs(first.page);
        const again = createNoticePage('recovered-hand-over-again', 'memory', {
            connectionOf: first,
            receive: async (msg) => await tab.deliver(msg)
        });
        setPageTime(again.page, leaseEndMs);
        await runTabsUntil([again.page], leaseEndMs + 2_000);
        held.resolve();
        await runTabsUntil([again.page], leaseEndMs + 4_000);

        expect(heard).toEqual(['1', '2', 'handled 2', '3']);
    });
});
