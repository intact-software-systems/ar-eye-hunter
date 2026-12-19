import { describe, expect, it } from 'vitest';

import { AtMostOnceRuns } from '@shared/resilience/at-most-once-runs.ts';

describe('at-most-once runs', () => {
    it('lets a key run once, and leaves it once that run is done', () => {
        const runs = new AtMostOnceRuns<string>({ maxKeys: 4 });

        expect(runs.begin('a').kind).toBe('run');
        runs.finish('a', 'done');

        expect(runs.begin('a').kind).toBe('done');
        expect(runs.isBegun('a')).toBe(true);
        expect(runs.isBegun('b')).toBe(false);
    });

    it('lets a key run again once its run failed, still remembering that it began', () => {
        const runs = new AtMostOnceRuns<string>({ maxKeys: 4 });
        runs.begin('a');
        runs.finish('a', 'failed');

        expect(runs.isBegun('a')).toBe(true);
        expect(runs.begin('a').kind).toBe('run');
        runs.finish('a', 'done');
        expect(runs.begin('a').kind).toBe('done');
    });

    it('answers a key whose run is in progress with that run, settled once it finishes either way', async () => {
        const runs = new AtMostOnceRuns<string>({ maxKeys: 4 });
        runs.begin('a');
        const waiting = runs.begin('a');
        const again = runs.begin('a');
        if (waiting.kind !== 'running' || again.kind !== 'running') {
            throw new Error(`Expected the run in progress, got ${waiting.kind} and ${again.kind}`);
        }
        const settled: string[] = [];
        void waiting.settled.then(() => settled.push('settled'));
        await Promise.resolve();
        expect(settled).toEqual([]);

        runs.finish('a', 'failed');
        await waiting.settled;
        await again.settled;

        expect(settled).toEqual(['settled']);
        expect(runs.begin('a').kind).toBe('run');
    });

    it('holds at most its keys, the first begun leaving first', () => {
        const runs = new AtMostOnceRuns<string>({ maxKeys: 2 });
        for (const key of ['a', 'b', 'c']) {
            runs.begin(key);
            runs.finish(key, 'done');
        }

        expect(runs.isBegun('a')).toBe(false);
        expect(runs.begin('a').kind).toBe('run');
        expect(runs.begin('c').kind).toBe('done');
    });

    it('refuses a bound that is not a positive whole number', () => {
        expect(() => new AtMostOnceRuns<string>({ maxKeys: 0 })).toThrow();
    });
});
