import { describe, expect, it } from 'vitest';

import { ALVolatileSessionReleaseQueue } from '@shared/alm/volatile-budget/al-volatile-session-release-queue.ts';

describe('ALVolatileSessionReleaseQueue', () => {
    it('holds one release per id however often its deadline moves later, and releases it at the latest', () => {
        const queue = new ALVolatileSessionReleaseQueue();
        queue.push({ msgId: 'raised', deadlineAtMs: 1_000 });
        queue.push({ msgId: 'other', deadlineAtMs: 1_500 });

        for (let raise = 1; raise <= 100; raise += 1) {
            queue.moveLater('raised', 1_000 + raise * 10);
        }

        expect(queue.size).toBe(2);
        expect(queue.popDue(1_999)).toEqual({ msgId: 'other', deadlineAtMs: 1_500 });
        expect(queue.popDue(1_999)).toBeUndefined();
        expect(queue.popDue(2_000)).toEqual({ msgId: 'raised', deadlineAtMs: 2_000 });
        expect(queue.size).toBe(0);
    });

    it('keeps releases in deadline order after a move among many', () => {
        const queue = new ALVolatileSessionReleaseQueue();
        for (const [msgId, deadlineAtMs] of [['a', 10], ['b', 20], ['c', 30], ['d', 40]] as const) {
            queue.push({ msgId, deadlineAtMs });
        }

        queue.moveLater('a', 35);

        expect([queue.popDue(100), queue.popDue(100), queue.popDue(100), queue.popDue(100)].map((release) => release?.msgId))
            .toEqual(['b', 'c', 'a', 'd']);
    });
});
