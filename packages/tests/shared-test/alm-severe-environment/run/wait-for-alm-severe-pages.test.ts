import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AlmSeverePageEvent } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/record/decode-alm-severe-page-events.ts';
import { AlmSeverePageWatch } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-page-watch.ts';
import {
    waitForAlmSevereRecipeEnds,
    waitForAlmSevereStreamStart
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/wait-for-alm-severe-pages.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { AGENT_IDS, toPageEvent, toRecipeEndEvent } from './alm-severe-page-watch-fixture.ts';

const SEND_STARTED = 'rallar.browser.messages.send_started';

/** What the harness reads of these events, each at its time from now. */
function toWaitOn(events: readonly (readonly [number, AlmSeverePageEvent])[]) {
    const watch = new AlmSeverePageWatch(AGENT_IDS);
    events.forEach(([afterMs, event]) => setTimeout(() => watch.recordEvents([event]), afterMs));
    return { timers: createDefaultTimers(), readWatch: () => watch };
}

/** What the wait resolves with, and how long after its start. */
async function settle<T>(wait: Promise<T>): Promise<Readonly<{ value: T; afterMs: number; }>> {
    const startedAt = Date.now();
    const settled = wait.then((value) => ({ value, afterMs: Date.now() - startedAt }));
    await vi.runAllTimersAsync();
    return await settled;
}

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('the wait for the first sends', () => {
    it('answers the first send of the publisher that started last, and no later send of either', async () => {
        const { value } = await settle(waitForAlmSevereStreamStart(
            toWaitOn([
                [10, toPageEvent('agent-a', SEND_STARTED, { atEpochMs: 1000 })],
                [20, toPageEvent('agent-a', SEND_STARTED, { atEpochMs: 1200 })],
                [1000, toPageEvent('agent-b', SEND_STARTED, { atEpochMs: 1150 })]
            ]),
            60_000
        ));

        expect(value.right).toBe(1150);
    });

    it('stops at once with the recipe\'s own error when a page\'s recipe fails first', async () => {
        const { value, afterMs } = await settle(waitForAlmSevereStreamStart(
            toWaitOn([
                [10, toPageEvent('agent-a', SEND_STARTED, { atEpochMs: 1000 })],
                [5000, toRecipeEndEvent('agent-c', 'No topology within 45000 ms.')]
            ]),
            60_000
        ));

        expect(value.left).toEqual([expect.stringMatching(/subscriber failed: No topology within 45000 ms\./)]);
        expect(afterMs).toBeLessThan(5500);
    });

    it('stops at a recipe that ended ok before anything was sent', async () => {
        const { value } = await settle(waitForAlmSevereStreamStart(toWaitOn([[10, toRecipeEndEvent('agent-b')]]), 60_000));

        expect(value.left).toEqual([expect.stringContaining('joining-publisher ended ok')]);
    });

    it('says so when neither happened in time', async () => {
        const { value, afterMs } = await settle(waitForAlmSevereStreamStart(toWaitOn([]), 60_000));

        expect(value.left).toEqual([expect.stringContaining('60000 ms')]);
        expect(afterMs).toBeGreaterThanOrEqual(60_000);
    });

    it('fails with what ended the reading of the journal', async () => {
        const wait = waitForAlmSevereStreamStart({
            timers: createDefaultTimers(),
            readWatch: () => {
                throw new Error('the journal cannot be read');
            }
        }, 60_000);

        await expect(wait).rejects.toThrow('the journal cannot be read');
    });
});

describe('the wait for the ends of the recipes', () => {
    it('names no player once each recipe ended, however it did', async () => {
        const { value, afterMs } = await settle(waitForAlmSevereRecipeEnds(
            toWaitOn([
                [10, toRecipeEndEvent('agent-a')],
                [20, toRecipeEndEvent('agent-b', 'timed out')],
                [3000, toRecipeEndEvent('agent-c')]
            ]),
            60_000
        ));

        expect(value).toEqual([]);
        expect(afterMs).toBeLessThan(3500);
    });

    it('names each player whose recipe did not end in time', async () => {
        const { value } = await settle(waitForAlmSevereRecipeEnds(toWaitOn([[10, toRecipeEndEvent('agent-a')]]), 5000));

        expect(value).toEqual(['joining-publisher', 'subscriber']);
    });
});
