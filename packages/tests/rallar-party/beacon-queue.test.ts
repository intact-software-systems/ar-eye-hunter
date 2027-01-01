import { expect, test } from 'vitest';

import {
    enqueueBeaconWord,
    nextBeaconBatch,
    reconcileBeaconQueue,
    type BeaconQueue
} from '../../../apps/rallar-party/src/beacon-queue.ts';

test('a delayed acknowledgement removes only the contiguous confirmed prefix', () => {
    let queue: BeaconQueue = { index: 4, words: [] };
    for (const word of ['bay', 'sail', 'oar', 'sea', 'fog', 'sun', 'wind', 'tide', 'wave']) {
        queue = enqueueBeaconWord(queue, word);
    }
    expect(queue.words).toHaveLength(8);
    expect(nextBeaconBatch(queue)).toEqual({ index: 4, words: ['bay', 'sail', 'oar', 'sea'] });
    expect(nextBeaconBatch(reconcileBeaconQueue(queue, 6))).toEqual({
        index: 6,
        words: ['oar', 'sea', 'fog', 'sun']
    });
    expect(reconcileBeaconQueue(queue, 15)).toEqual({ index: 15, words: [] });
});

test.each([0, 350, 1200])('six typists, three words per second, %i ms replies and a lost reply', (delay) => {
    const results = Array.from({ length: 6 }, (_, seat) => {
        let queue: BeaconQueue = { index: 0, words: [] };
        let due = 0;
        let dropped = false;
        let maximum = 0;
        let paused = 0;
        const accepted: string[] = [];
        for (let ms = 0; ms < 20000; ms += 10) {
            if (ms >= due) {
                queue = reconcileBeaconQueue(queue, accepted.length);
            }
            if (ms % 1000 === 0 || ms % 1000 === 330 || ms % 1000 === 670) {
                if (queue.words.length === 8) {
                    paused++;
                    continue;
                }
                queue = enqueueBeaconWord(queue, seat + '-' + ms);
                maximum = Math.max(maximum, queue.words.length);
            }
            if (ms >= due && queue.words.length) {
                const batch = nextBeaconBatch(queue);
                expect(batch.index).toBe(accepted.length);
                accepted.push(...batch.words);
                due = ms + delay;
                if (!dropped && ms >= 3000) {
                    dropped = true;
                    due += 500;
                }
            }
        }
        expect(new Set(accepted).size).toBe(accepted.length);
        expect(maximum).toBeLessThanOrEqual(8);
        expect(reconcileBeaconQueue(queue, accepted.length).words.length + accepted.length + paused).toBe(60);
        expect(paused).toBe(delay === 1200 ? 1 : 0);
        expect(maximum).toBe(delay === 0 ? 2 : delay === 350 ? 4 : 8);
        return accepted.length;
    });
    expect(new Set(results).size).toBe(1);
    expect(results[0]).toBeGreaterThanOrEqual(56);
});
