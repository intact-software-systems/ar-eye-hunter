import { describe, expect, it } from 'vitest';

import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';

describe('the virtual clock', () => {
    it('runs tasks by their time and, at one time, by their order', async () => {
        const clock = new VirtualClock(1_000);
        const ran: string[] = [];
        for (const [name, delayMs] of [['late', 30], ['first', 10], ['second', 10], ['soon', 5]] as const) {
            clock.schedule(delayMs, () => ran.push(`${name}@${clock.nowMs()}`));
        }

        await clock.runUntil(1_020);

        expect(ran).toEqual(['soon@1005', 'first@1010', 'second@1010']);
        expect(clock.nowMs()).toBe(1_020);
    });

    it('settles the promises of one task before the next task runs', async () => {
        const clock = new VirtualClock(0);
        const ran: string[] = [];
        clock.schedule(1, () => {
            void (async () => {
                for (let step = 0; step < 50; step += 1) {
                    await undefined;
                }
                ran.push('promises');
            })();
        });
        clock.schedule(1, () => ran.push('next task'));

        await clock.runUntil(1);

        expect(ran).toEqual(['promises', 'next task']);
    });

    it('does not run a cancelled task, and says when work never settles', async () => {
        const clock = new VirtualClock(0);
        const cancel = clock.schedule(1, () => {
            throw new Error('ran');
        });
        cancel();
        const never = new Promise<void>(() => undefined);

        await expect(clock.runUntilSettled(never, 100)).rejects.toThrow('within 100 ms');
    });
});
