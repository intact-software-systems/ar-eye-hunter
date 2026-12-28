import {
    describe,
    expect,
    it
} from 'vitest';

import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';

import { createManualTimers } from './manual-timers.ts';

/** Lets every task that is due start, and arm its hold, before the clock moves. */
async function settleTurns(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('keyed serial runs', () => {
    it('runs the tasks of one key one at a time, in the order they were given', async () => {
        const runs = new KeyedSerialRuns<string>();
        const steps: string[] = [];
        const first = Promise.withResolvers<void>();

        const a = runs.run('k', async () => {
            steps.push('start a');
            await first.promise;
            steps.push('end a');
        });
        const b = runs.run('k', () => {
            steps.push('b');
        });
        await Promise.resolve();
        expect(steps).toEqual(['start a']);

        first.resolve();
        await Promise.all([a, b]);
        expect(steps).toEqual(['start a', 'end a', 'b']);
    });

    it('runs another key while one key waits on a task that never settles', async () => {
        const runs = new KeyedSerialRuns<string>();
        const ran: string[] = [];
        void runs.run('stuck', () => new Promise<void>(() => {}));
        void runs.run('stuck', () => {
            ran.push('behind the stuck task');
        });

        await runs.run('free', () => {
            ran.push('free');
        });

        expect(ran).toEqual(['free']);
    });

    it('gives each task\'s result to its own caller', async () => {
        const runs = new KeyedSerialRuns<string>();

        const results = await Promise.all([runs.run('k', async () => 'first'), runs.run('k', () => 2)]);

        expect(results).toEqual(['first', 2]);
    });

    it('gives a failed task\'s error to its own caller, and runs the next task of the key all the same', async () => {
        const runs = new KeyedSerialRuns<string>();
        const ran: string[] = [];

        const failed = runs.run('k', () => {
            throw new Error('the task failed');
        });
        const next = runs.run('k', () => {
            ran.push('next');
        });

        await expect(failed).rejects.toThrow('the task failed');
        await next;
        expect(ran).toEqual(['next']);
    });

    it('settles whenIdle once everything given for the key so far has run, and at once for an idle key', async () => {
        const runs = new KeyedSerialRuns<string>();
        const steps: string[] = [];
        const first = Promise.withResolvers<void>();
        void runs.run('k', async () => {
            await first.promise;
            steps.push('first');
        });
        void runs.run('k', () => Promise.reject(new Error('a failure whenIdle does not carry'))).catch(() => {});

        const idle = runs.whenIdle('k').then(() => steps.push('idle'));
        await runs.whenIdle('other');
        expect(steps).toEqual([]);

        first.resolve();
        await idle;
        expect(steps).toEqual(['first', 'idle']);
    });

    it('counts the tasks of a key that wait or hold it, and forgets a key with none', async () => {
        const runs = new KeyedSerialRuns<string>();
        const first = Promise.withResolvers<void>();
        const held = runs.run('k', () => first.promise);
        const failed = runs.run('k', () => Promise.reject(new Error('the task failed'))).catch(() => {});
        expect([runs.getPendingCount('k'), runs.getPendingCount('other')]).toEqual([2, 0]);

        first.resolve();
        await held;
        await failed;
        await runs.whenIdle('k');

        expect(runs.getPendingCount('k')).toBe(0);
    });

    it('starts the key\'s next task once a task held the key for its hold bound, and still gives that task its own result', async () => {
        const timers = createManualTimers(0);
        const runs = new KeyedSerialRuns<string>({ timers, maxHoldMs: 1_000 });
        const stuck = Promise.withResolvers<string>();
        const steps: string[] = [];
        const held = runs.run('k', async () => {
            steps.push('start stuck');
            return await stuck.promise;
        });
        const next = runs.run('k', () => {
            steps.push('next');
        });

        await settleTurns();
        await timers.advance(999);
        expect(steps).toEqual(['start stuck']);
        await timers.advance(1);
        await next;
        expect(steps).toEqual(['start stuck', 'next']);

        stuck.resolve('late');
        expect(await held).toBe('late');
    });

    it('tells a task it no longer holds its key once its hold bound passed and the key\'s next task started', async () => {
        const timers = createManualTimers(0);
        const runs = new KeyedSerialRuns<string>({ timers, maxHoldMs: 1_000 });
        const stuck = Promise.withResolvers<void>();
        const holds: string[] = [];
        const held = runs.run('k', async (turn) => {
            holds.push(`stuck at its start: ${turn.holdsKey()}`);
            await stuck.promise;
            holds.push(`stuck once it settles: ${turn.holdsKey()}`);
        });
        const next = runs.run('k', (turn) => {
            holds.push(`next: ${turn.holdsKey()}`);
        });

        await settleTurns();
        await timers.advance(1_000);
        await next;
        stuck.resolve();
        await held;

        expect(holds).toEqual(['stuck at its start: true', 'next: true', 'stuck once it settles: false']);
    });

    it('counts the hold bound from the task\'s start, and drops its timer when the task settles first', async () => {
        const timers = createManualTimers(0);
        const runs = new KeyedSerialRuns<string>({ timers, maxHoldMs: 1_000 });
        const first = Promise.withResolvers<void>();
        const steps: string[] = [];
        void runs.run('k', async () => await first.promise);
        void runs.run('k', () => new Promise<void>(() => steps.push('second started')));
        const third = runs.run('k', () => {
            steps.push('third');
        });

        await settleTurns();
        await timers.advance(600);
        first.resolve();
        await settleTurns();
        await timers.advance(600);
        expect(steps).toEqual(['second started']);
        await timers.advance(400);
        await third;
        await settleTurns();

        expect(steps).toEqual(['second started', 'third']);
        expect(timers.pendingCount()).toBe(0);
    });
});
