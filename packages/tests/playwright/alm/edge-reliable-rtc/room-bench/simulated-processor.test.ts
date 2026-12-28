import { describe, expect, it } from 'vitest';

import { SimulatedProcessor } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-processor.ts';
import { SimulatedRealm } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-realm.ts';
import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';

/** A page whose work takes what the test says, on a machine clock that stands still otherwise. */
function createSlowPage() {
    const clock = new VirtualClock(0);
    let machineMs = 1_000;
    const processor = new SimulatedProcessor(clock, () => machineMs);
    const realm = new SimulatedRealm('slow', clock, 1);
    realm.startProcessor(processor);
    const ran: string[] = [];
    const work = (name: string, tookMs: number) => () => {
        ran.push(`${name}@${clock.nowMs()}`);
        machineMs += tookMs;
    };
    return { clock, processor, realm, ran, work, passMachineMs: (ms: number) => machineMs += ms };
}

describe('a page whose work takes time', () => {
    it('comes to a task only when the one before is done, and in the order they were due', async () => {
        const { clock, processor, realm, ran, work } = createSlowPage();
        realm.schedule(10, work('long', 50));
        realm.schedule(20, work('second', 5));
        realm.schedule(15, work('first', 5));
        realm.schedule(200, work('rested', 1));

        await clock.runUntil(300);

        expect(ran).toEqual(['long@10', 'first@60', 'second@65', 'rested@200']);
        expect(processor.tasks.map(({ dueAtMs, startedAtMs, tookMs }) => [dueAtMs, startedAtMs, tookMs])).toEqual([
            [10, 10, 50],
            [15, 60, 5],
            [20, 65, 5],
            [200, 200, 1]
        ]);
        expect(processor.getWaitingCount()).toBe(0);
    });

    it('counts what the promises of a task take as its own time', async () => {
        const { clock, realm, ran, work, passMachineMs } = createSlowPage();
        realm.schedule(10, () => {
            void Promise.resolve().then(() => passMachineMs(30));
        });
        realm.schedule(11, work('next', 1));

        await clock.runUntil(100);

        expect(ran).toEqual(['next@40']);
    });

    it('does not run a task that was cancelled while it waited', async () => {
        const { clock, realm, ran, work } = createSlowPage();
        realm.schedule(10, work('long', 50));
        const cancel = realm.schedule(20, work('cancelled', 5));
        clock.schedule(30, cancel);

        await clock.runUntil(100);

        expect(ran).toEqual(['long@10']);
    });

    it('leaves the other pages their own time', async () => {
        const { clock, realm, ran, work } = createSlowPage();
        const other = new SimulatedRealm('other', clock, 2);
        realm.schedule(10, work('long', 50));
        other.schedule(20, () => ran.push(`other@${clock.nowMs()}`));

        await clock.runUntil(100);

        expect(ran).toEqual(['long@10', 'other@20']);
    });
});
