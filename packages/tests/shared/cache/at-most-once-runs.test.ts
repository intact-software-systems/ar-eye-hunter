import { describe, expect, it } from 'vitest';

import { AtMostOnceRuns } from '@shared/cache/at-most-once-runs.ts';

describe('at-most-once runs', () => {
    it('lets a key run once, and leaves it once that run is done', async () => {
        const runs = new AtMostOnceRuns<string>({ maxKeys: 4 });
        const ran: string[] = [];

        await runs.run('a', async () => void ran.push('a'));
        await runs.run('a', async () => void ran.push('a again'));

        expect(ran).toEqual(['a']);
        expect(runs.isKnown('a')).toBe(true);
        expect(runs.isKnown('b')).toBe(false);
    });

    it('answers a key whose run is in progress with that run, settled once it finishes', async () => {
        const runs = new AtMostOnceRuns<string>({ maxKeys: 4 });
        const first = Promise.withResolvers<void>();
        const ran: string[] = [];
        const running = runs.run('a', async () => {
            ran.push('first');
            await first.promise;
        });
        const settled: string[] = [];
        const waiting = runs.run('a', async () => void ran.push('second')).then(() => settled.push('second'));
        const again = runs.run('a', async () => void ran.push('third')).then(() => settled.push('third'));
        await Promise.resolve();
        expect(settled).toEqual([]);
        expect(runs.isKnown('a')).toBe(true);

        first.resolve();
        await Promise.all([running, waiting, again]);

        expect(settled).toEqual(['second', 'third']);
        expect(ran).toEqual(['first']);
    });

    it('holds at most its keys, the first done leaving first', async () => {
        const runs = new AtMostOnceRuns<string>({ maxKeys: 2 });
        const ran: string[] = [];
        for (const key of ['a', 'b', 'c', 'a', 'c']) {
            await runs.run(key, async () => void ran.push(key));
        }

        expect(ran).toEqual(['a', 'b', 'c', 'a']);
    });

    // A waiter joins the run it found in progress: it does not run the key again, though the done key could have been
    // forgotten meanwhile.
    it('settles a waiter on a run in progress once it finishes, though more keys than it holds were done meanwhile', async () => {
        const runs = new AtMostOnceRuns<string>({ maxKeys: 2 });
        const first = Promise.withResolvers<void>();
        const ran: string[] = [];
        const running = runs.run('a', async () => {
            ran.push('a');
            await first.promise;
        });
        const waiting = runs.run('a', async () => void ran.push('a again'));
        for (const key of ['b', 'c', 'd']) {
            await runs.run(key, async () => void ran.push(key));
        }

        expect(runs.isKnown('a')).toBe(true);
        first.resolve();
        await Promise.all([running, waiting]);

        expect(ran).toEqual(['a', 'b', 'c', 'd']);
        await runs.run('a', async () => void ran.push('a later'));
        expect(ran).toEqual(['a', 'b', 'c', 'd']);
    });

    it('remembers a key it saw without running it, which then runs once', async () => {
        const runs = new AtMostOnceRuns<string>({ maxKeys: 4 });
        const ran: string[] = [];
        runs.note('a');
        expect(runs.isKnown('a')).toBe(true);

        await runs.run('a', async () => {
            ran.push('a');
            runs.note('a');
        });
        runs.note('a');
        await runs.run('a', async () => void ran.push('a again'));

        expect(ran).toEqual(['a']);
    });

    it.each(
        [
            ['rejects', async () => await Promise.reject(new Error('failed'))],
            ['throws synchronously', () => {
                throw new Error('failed');
            }]
        ] as const
    )('gives a run that %s to its caller and to a waiter that joined it, and never runs the key again', async (_, start) => {
        const runs = new AtMostOnceRuns<string>({ maxKeys: 4 });
        const release = Promise.withResolvers<void>();
        const ran: string[] = [];
        const running = runs.run('a', async () => {
            ran.push('a');
            await release.promise;
            await start();
        });
        const waiting = runs.run('a', async () => void ran.push('a again'));
        release.resolve();

        await expect(running).rejects.toThrow('failed');
        await expect(waiting).rejects.toThrow('failed');
        await runs.run('a', async () => void ran.push('a later'));
        expect(ran).toEqual(['a']);
        expect(runs.isKnown('a')).toBe(true);
    });

    it('refuses a bound that is not a positive whole number', () => {
        expect(() => new AtMostOnceRuns<string>({ maxKeys: 0 })).toThrow();
    });
});
