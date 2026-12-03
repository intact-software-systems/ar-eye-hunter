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

        await expect(turns.runWaiting()).resolves.toBe(true);
        await expect(answer).resolves.toBe('answered');
        expect(ran).toEqual(['a']);
        await expect(turns.runWaiting()).resolves.toBe(false);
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

        await expect(turns.runWaiting()).resolves.toBe(true);
        expect(ran).toEqual(['a']);

        await expect(turns.runWaiting()).resolves.toBe(true);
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
        await expect(turns.runWaiting()).resolves.toBe(false);
        expect(started).toEqual(['a', 'b']);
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

    it('never sends turns waiting behind slower turns direct: the bound counts no time spent running turns', async () => {
        const timers = createManualTimers(0);
        const turns = createOpenQueue(4, timers);
        const ran: string[] = [];
        const slow = Promise.withResolvers<void>();
        void turns.offer(async () => {
            ran.push('slow');
            await slow.promise;
        });
        void turns.offer(async () => {
            ran.push('behind-slow');
        });

        const running = turns.runWaiting();
        void turns.offer(async () => {
            ran.push('offered-during-turns');
        });
        await timers.advance(10 * MAX_WAIT_MS);
        expect(ran).toEqual(['slow']);
        slow.resolve();
        await running;
        await turns.runWaiting();

        expect(ran).toEqual(['slow', 'behind-slow', 'offered-during-turns']);
        // Back from its turns, the runner's next step is bounded again.
        expect(timers.pendingCount()).toBe(1);
    });

    it('starts every turn waiting at once when one step outlasts the bound, each once, and refuses turns until the next step', async () => {
        const timers = createManualTimers(0);
        const turns = createOpenQueue(4, timers);
        const ran: string[] = [];
        const a = turns.offer(async () => {
            ran.push('a');
            return 'a';
        });
        void turns.offer(async () => {
            ran.push('b');
        });

        await timers.advance(MAX_WAIT_MS - 1);
        expect(ran).toEqual([]);
        await timers.advance(1);

        expect(ran).toEqual(['a', 'b']);
        await expect(a).resolves.toBe('a');
        expect(turns.offer(async () => {})).toBeUndefined();
        await expect(turns.runWaiting()).resolves.toBe(false);
        turns.close();
        expect(ran).toEqual(['a', 'b']);
    });

    it('arms the bound again for each step', async () => {
        const timers = createManualTimers(0);
        const turns = createOpenQueue(4, timers);
        const ran: string[] = [];
        void turns.offer(async () => {
            ran.push('a');
        });

        await timers.advance(MAX_WAIT_MS - 1_000);
        turns.startStep();
        await timers.advance(MAX_WAIT_MS - 1);
        expect(ran).toEqual([]);
        await timers.advance(1);

        expect(ran).toEqual(['a']);
        turns.startStep();
        expect(turns.offer(async () => {})).toBeDefined();
    });

    it('arms nothing while it is closed or running turns', async () => {
        const timers = createManualTimers(0);
        const turns = createQueue(4, timers);
        turns.startStep();
        expect(timers.pendingCount()).toBe(0);
        turns.open();
        expect(timers.pendingCount()).toBe(1);

        const slowTurn = Promise.withResolvers<void>();
        void turns.offer(() => slowTurn.promise);
        const running = turns.runWaiting();
        expect(timers.pendingCount()).toBe(0);
        slowTurn.resolve();
        await running;
        turns.close();
        turns.startStep();
        expect(timers.pendingCount()).toBe(0);
    });

    it('bounds the step after the turns ran: a turn offered while they ran starts at once past the bound', async () => {
        const timers = createManualTimers(0);
        const turns = createOpenQueue(4, timers);
        const ran: string[] = [];
        let offeredDuringTurns: Promise<void> | undefined;
        void turns.offer(async () => {
            offeredDuringTurns = turns.offer(async () => {
                ran.push('offered-during-turns');
            });
        });

        await turns.runWaiting();
        await timers.advance(MAX_WAIT_MS - 1);
        expect(ran).toEqual([]);
        await timers.advance(1);

        await offeredDuringTurns;
        expect(ran).toEqual(['offered-during-turns']);
    });
});
