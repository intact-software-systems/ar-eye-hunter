import { describe, expect, it } from 'vitest';

import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';

import '../../../../setup-browser-indexeddb.ts';
import type { InboundTestRuntime } from '../../inbound-runtime-test-fixture.ts';
import { admit, createNoticePage, runUntil, useNoticePageClock } from './notice-pages.ts';
import { STORAGES } from './session-look-pages.ts';

useNoticePageClock();

/** The controls the page sent about `chat`'s message `seq`, as their type and their status or reason. */
function readAnswers(page: InboundTestRuntime, seq: number): readonly string[] {
    return page.controlSends.flat().flatMap((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        if (control?.type === 'ack' && control.payload.ackedMsgId === `chat-${seq}`) {
            return [`ack ${control.payload.status}`];
        }
        return control?.type === 'nack' && control.payload.msgId === `chat-${seq}` ? [`nack ${control.payload.reason}`] : [];
    });
}

describe('a receipted copy that arrives below a session\'s position', () => {
    it.each(STORAGES)('on %s, is not answered as before the entry when the session gave its gap up', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-late-copy-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0, receipted: true });
        await admit(page, { seq: 3, priorSeq: 2, receipted: true });
        await runUntil(page, 7_500);
        expect(heard).toEqual([1, 'gave-up 2-2', 3]);

        await admit(page, { seq: 2, priorSeq: 1, receipted: true });
        await runUntil(page, 8_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 3]);
        expect(readAnswers(page, 2)).toEqual([]);
    });

    it.each(STORAGES)('on %s, is answered as before the entry when the session joined the conversation above it', async (storage) => {
        const { page, heard } = createNoticePage(`joined-late-copy-${storage}`, storage);
        await admit(page, { seq: 5, priorSeq: 0, receipted: true });
        await runUntil(page, 500);

        await admit(page, { seq: 3, priorSeq: 0, receipted: true });
        await runUntil(page, 1_000);

        expect(heard).toEqual(['started-here 1-4', 5]);
        expect(readAnswers(page, 3)).toEqual(['nack before-entry']);
    });
});
