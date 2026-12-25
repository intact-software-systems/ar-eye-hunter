import { describe, expect, it } from 'vitest';

import '../../../../setup-browser-indexeddb.ts';
import type { SessionCopy } from '../session-copies.ts';
import { admit, createNoticePage, runUntil, useNoticePageClock, type Heard } from './notice-pages.ts';
import { STORAGES } from './session-look-pages.ts';

// Cases carried from #1185's held-slot tests (D1109): a released run whose top copy's slot is gone.
useNoticePageClock();

interface TopExpiredShape {
    readonly shape: string;
    readonly held: readonly Omit<SessionCopy, 'orderingKey'>[];
    readonly after: readonly Omit<SessionCopy, 'orderingKey'>[];
    readonly heard: readonly Heard[];
}

const TOP_EXPIRED_SHAPES: readonly TopExpiredShape[] = [
    {
        // #1185 SE8: 3 and the expired 4 are held; 2 releases them, and 5, which names 4, arrives after.
        shape: 'at the top of the released run',
        held: [{ seq: 3, priorSeq: 2 }, { seq: 4, priorSeq: 3, ttlMs: 2_000 }],
        after: [{ seq: 5, priorSeq: 4 }, { seq: 6, priorSeq: 5 }],
        heard: [1, 2, 3, 'held-message-expired 4-4', 5, 6]
    },
    {
        // #1185 H3: the expired 3 is all 2 releases, and 4, which names 3, arrives after.
        shape: 'right after the arriving copy',
        held: [{ seq: 3, priorSeq: 2, ttlMs: 2_000 }],
        after: [{ seq: 4, priorSeq: 3 }],
        heard: [1, 2, 'held-message-expired 3-3', 4]
    }
];

describe('a session that passes a held copy whose lifetime ended', () => {
    it.each(STORAGES.flatMap((storage) => TOP_EXPIRED_SHAPES.map((shape) => ({ storage, ...shape }))))(
        'on $storage, tells the copy expired $shape and delivers the copies after it',
        async ({ storage, held, after, heard: expected }) => {
            const { page, heard } = createNoticePage(`passed-top-expired-${storage}-${held.length}`, storage);
            await admit(page, { seq: 1, priorSeq: 0 });
            for (const copy of held) {
                await admit(page, copy);
            }
            await runUntil(page, 3_000, 1_000);
            await admit(page, { seq: 2, priorSeq: 1 });
            for (const copy of after) {
                await admit(page, copy);
            }
            await runUntil(page, 4_000);

            expect(heard).toEqual(expected);
        }
    );
});

describe('a session that passes a held copy whose slot ended, with no copy after it', () => {
    // The slot of a held copy outlives its lifetime; only a pass after the slot ended tells the copy at the top of the
    // passed run in the record's step. 3, which the app has no consumer for yet, postpones 2's give-up until then.
    it.each(STORAGES)('on %s, tells the copy at the top of the run 2 releases expired, after the copy below it', async (storage) => {
        const consumers = { third: false };
        const { page, heard } = createNoticePage(`passed-top-slot-ended-arrival-${storage}`, storage, {
            consumes: (msg) => msg.ordering?.seq !== 3 || consumers.third
        });
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2 });
        await admit(page, { seq: 4, priorSeq: 3, ttlMs: 2_000 });
        await runUntil(page, 14_000, 1_000);
        await admit(page, { seq: 2, priorSeq: 1 });
        consumers.third = true;
        await runUntil(page, 15_000);

        expect(heard).toEqual([1, 2, 3, 'held-message-expired 4-4']);
    });

    it.each(STORAGES)('on %s, tells the copy at the top of the run a give-up passes expired', async (storage) => {
        const consumers = { third: false };
        const { page, heard } = createNoticePage(`passed-top-slot-ended-give-up-${storage}`, storage, {
            consumes: (msg) => msg.ordering?.seq !== 3 || consumers.third
        });
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, ttlMs: 2_000 });
        await runUntil(page, 16_000, 1_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 'held-message-expired 3-3']);
    });
});

describe('a session whose two released runs each end at a copy whose lifetime ended', () => {
    // #1185 gap-timers: 2 releases the expired 3, and 4 the expired 6, whose record says 5 was sent to others.
    it.each(STORAGES)('on %s, tells 3 and 6 expired, each in its place, and delivers 7', async (storage) => {
        const { page, heard } = createNoticePage(`passed-two-expired-tops-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, ttlMs: 300 });
        await admit(page, { seq: 6, priorSeq: 4, ttlMs: 300 });
        await runUntil(page, 1_000);
        await admit(page, { seq: 2, priorSeq: 1 });
        await runUntil(page, 2_000);
        await admit(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 32_000, 1_000);
        await admit(page, { seq: 7, priorSeq: 6 });
        await runUntil(page, 32_500);

        expect(heard).toEqual([1, 2, 'held-message-expired 3-3', 4, 'held-message-expired 6-6', 7]);
    });
});

describe('a session whose give-up passes a held copy a newer copy of its key replaced', () => {
    // #1185 H1: the live 3 below the replaced 4 is delivered, and 4 is told in its place.
    it.each(STORAGES)('on %s, tells 2 given up, delivers 3, tells 4 replaced, then delivers 5 and 6', async (storage) => {
        const { page, heard } = createNoticePage(`passed-replaced-above-live-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2 });
        await admit(page, { seq: 4, priorSeq: 3, supersedenceKey: 'feed' });
        await admit(page, { seq: 5, priorSeq: 4, supersedenceKey: 'feed' });
        await runUntil(page, 8_000, 1_000);
        await admit(page, { seq: 6, priorSeq: 5 });
        await runUntil(page, 8_500);

        expect(heard).toEqual([1, 'gave-up 2-2', 3, 'held-message-replaced 4-4', 5, 6]);
    });
});
