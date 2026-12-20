import { describe, expect, it } from 'vitest';

import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { tellALInboundUnfinishedPredecessor } from '@shared/alm/inbound/session-conversation/tell-al-inbound-unfinished-predecessor.ts';

import '../../../../setup-browser-indexeddb.ts';
import { session } from '../session-copies.ts';
import { admit, createNoticePage, runUntil, useNoticePageClock } from './notice-pages.ts';
import { STORAGES } from './session-look-pages.ts';

useNoticePageClock();

describe('the telling of a session\'s predecessor whose delivery ended for good', () => {
    // The row a teller read ended for good, and another row owns the slot now: the copy is that row's to deliver.
    it.each(STORAGES)('on %s, tells nothing of a slot another row owns, which then delivers it', async (storage) => {
        const notices = createNoticePage(`unfinished-other-owner-${storage}`, storage);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        await runUntil(notices.page, 250);
        const noted: string[] = [];
        const trackKey = toALOrderingTrackKey(session({ orderingKey: 'chat', seq: 2, priorSeq: 1 }))!;
        const slot = await notices.page.stores.admissionStore.readBufferedRelease({ trackKey, seq: 2, nowMs: Date.now() });
        const owner = slot?.snapshot.delivery?.effectId;
        expect(owner).toBeDefined();
        const told = await tellALInboundUnfinishedPredecessor({
            admissionStore: notices.page.stores.admissionStore,
            clock: { nowMs: () => Date.now() },
            signal: new AbortController().signal,
            conversationLook: { noteNotice: (_trackKey, message) => noted.push(message.msgId) }
        }, { kind: 'unfinished', trackKey, seq: 2, effectId: `${owner}-ended` });
        notices.listening = true;
        await runUntil(notices.page, 1_000);

        expect(told).toBe('retry');
        expect(noted).toEqual([]);
        expect(notices.heard).toEqual([1, 2]);
    });
});
