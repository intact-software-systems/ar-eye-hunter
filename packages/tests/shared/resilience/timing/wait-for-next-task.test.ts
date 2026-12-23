import { waitForNextTask } from '@shared/resilience/timing/wait-for-next-task.ts';
import { expect, it } from 'vitest';

it('resolves after every microtask of the current task, those they queue included', async () => {
    const order: string[] = [];
    const next = waitForNextTask().then(() => order.push('next task'));
    void Promise.resolve().then(() => {
        order.push('microtask');
        void Promise.resolve().then(() => order.push('nested microtask'));
    });
    order.push('current task');
    await next;
    expect(order).toEqual(['current task', 'microtask', 'nested microtask', 'next task']);
});
