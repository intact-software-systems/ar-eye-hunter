import {
    describe,
    expect,
    it
} from 'vitest';

import { ALWorkTurnQueue } from '@shared/alm/work/al-work-turn-queue.ts';

import { createManualTimers, type ManualTimers } from '../../resilience/manual-timers.ts';

const MAX_WAIT_MS = 3_000;

function createQueue(maxWaiting: number, timers: ManualTimers = createManualTimers(0)): ALWorkTurnQueue {
    return new ALWorkTurnQueue({ maxWaiting, maxWaitMs: MAX_WAIT_MS, timers });
}

function createOpenQueue(maxWaiting: number, timers?: ManualTimers): ALWorkTurnQueue {
    const turns = createQueue(maxWaiting, timers);
    turns.open();
    return turns;
}

describe('bounded turn queue', () => {
    it('refuses a turn while it is closed, so its caller runs the task itself', () => {
        const turns = createQueue(4);
        let ran = false;

        expect(turns.offer(async () => {
            ran = true;
        })).toBeUndefined();
        expect(ran).toBe(false);
    });

    it('runs nothing it took until its runner runs the waiting turns', async () => {
        const turns = createOpenQueue(4);
        const ran: string[] = [];

        const answer = turns.offer(async () => {
            ran.push('a');
            return 'answered';
        });
        await Promise.resolve();
        expect(ran).toEqual([]);
        expect(turns.hasWaiting()).toBe(true);

        await expect(turns.runWaiting()).resolves.toBe(true);
        await expect(answer).resolves.toBe('answered');
        expect(ran).toEqual(['a']);
        expect(turns.hasWaiting()).toBe(false);
    });

    it('runs the waiting turns oldest first, each after the one before it settled', async () => {
        const turns = createOpenQueue(4);
        const steps: string[] = [];
        const first = Promise.withResolvers<void>();
        void turns.offer(async () => {
            steps.push('start a');
            await first.promise;
            steps.push('end a');
        });
        void turns.offer(async () => {
            steps.push('b');
        });

        const running = turns.runWaiting();
        await Promise.resolve();
        expect(steps).toEqual(['start a']);
        first.resolve();
        await running;

        expect(steps).toEqual(['start a', 'end a', 'b']);
    });

    it('leaves a turn offered while the waiting turns run to the next run', async () => {
        const turns = createOpenQueue(4);
        const ran: string[] = [];
        void turns.offer(async () => {
            ran.push('a');
            void turns.offer(async () => {
                ran.push('offered during a');
            });
        });

        await turns.runWaiting();
        expect(ran).toEqual(['a']);
        expect(turns.hasWaiting()).toBe(true);

        await turns.runWaiting();
        expect(ran).toEqual(['a', 'offered during a']);
    });

    it('answers that it ran nothing when no turn waits', async () => {
        await expect(createOpenQueue(4).runWaiting()).resolves.toBe(false);
    });

    it('refuses a turn past its bound, and takes one again once a waiting turn started', async () => {
        const turns = createOpenQueue(2);
        const held = Promise.withResolvers<void>();
        void turns.offer(() => held.promise);
        void turns.offer(async () => {});

        expect(turns.offer(async () => {})).toBeUndefined();
        const running = turns.runWaiting();
        expect(turns.offer(async () => {})).toBeDefined();
        held.resolve();
        await running;
    });

    it('gives a turn\'s failure to its own caller and runs the turns behind it', async () => {
        const turns = createOpenQueue(4);
        const failed = turns.offer(async () => {
            throw new Error('turn failed');
        });
        const after = turns.offer(async () => 'after');

        await expect(turns.runWaiting()).resolves.toBe(true);
        await expect(failed).rejects.toThrow('turn failed');
        await expect(after).resolves.toBe('after');
    });

    it('starts every waiting turn at once when it closes, and refuses every turn after', async () => {
        const turns = createOpenQueue(4);
        const started: string[] = [];
        const held = Promise.withResolvers<void>();
        const a = turns.offer(async () => {
            started.push('a');
            await held.promise;
        });
        const b = turns.offer(async () => {
            started.push('b');
        });

        turns.close();

        expect(started).toEqual(['a', 'b']);
        expect(turns.hasWaiting()).toBe(false);
        expect(turns.offer(async () => {})).toBeUndefined();
        held.resolve();
        await Promise.all([a, b]);
    });

    it('stops a run of the waiting turns where a close started the rest', async () => {
        const turns = createOpenQueue(4);
        const ran: string[] = [];
        void turns.offer(async () => {
            ran.push('a');
            turns.close();
        });
        void turns.offer(async () => {
            ran.push('b');
        });

        await turns.runWaiting();

        expect(ran).toEqual(['a', 'b']);
    });

    it('takes turns again once it is opened after a close', async () => {
        const turns = createOpenQueue(4);
        turns.close();
        turns.open();

        const answer = turns.offer(async () => 'reopened');
        await turns.runWaiting();

        await expect(answer).resolves.toBe('reopened');
    });

    it('refuses a bound below one', () => {
        expect(() => createQueue(0)).toThrow('A bounded turn queue takes at least one turn');
    });

    it('runs a turn that waited its bound unstarted at once, beside whatever the runner runs, and only once', async () => {
        const timers = createManualTimers(0);
        const turns = createOpenQueue(4, timers);
        const ran: string[] = [];
        const overdue = turns.offer(async () => {
            ran.push('overdue');
            return 'overdue';
        });

        await timers.advance(MAX_WAIT_MS - 1);
        expect(ran).toEqual([]);
        await timers.advance(1);

        expect(ran).toEqual(['overdue']);
        await expect(overdue).resolves.toBe('overdue');
        expect(turns.hasWaiting()).toBe(false);
        await expect(turns.runWaiting()).resolves.toBe(false);
        turns.close();
        expect(ran).toEqual(['overdue']);
    });

    it('leaves the turns behind an overdue one to their runner, oldest first', async () => {
        const timers = createManualTimers(0);
        const turns = createOpenQueue(4, timers);
        const ran: string[] = [];
        void turns.offer(async () => {
            ran.push('overdue');
        });
        await timers.advance(1_000);
        void turns.offer(async () => {
            ran.push('a');
        });
        void turns.offer(async () => {
            ran.push('b');
        });

        await timers.advance(MAX_WAIT_MS - 1_000);
        await turns.runWaiting();

        expect(ran).toEqual(['overdue', 'a', 'b']);
    });

    it('cancels the wait bound of a turn its runner or a close started', async () => {
        const timers = createManualTimers(0);
        const turns = createOpenQueue(4, timers);
        void turns.offer(async () => {});
        void turns.offer(async () => {});
        expect(timers.pendingCount()).toBe(2);

        await turns.runWaiting();
        void turns.offer(async () => {});
        turns.close();

        expect(timers.pendingCount()).toBe(0);
    });
});
