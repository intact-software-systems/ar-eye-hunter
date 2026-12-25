import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AlmSeverePageWatch } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-page-watch.ts';
import { resumeAlmSevereGivenUpPages } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/resume-alm-severe-given-up-pages.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { AGENT_IDS, toPageEvent } from './alm-severe-page-watch-fixture.ts';

const RECOVERY_MS = 60_000;

/** Steps of the pages' way back, by the time each is read from the network's return, 0; and which page was resumed when. */
async function resumeAfter(steps: readonly (readonly [number, string, 'gave_up' | 'connected' | 'attempt_failed'])[]) {
    vi.setSystemTime(1_800_000_000_000);
    const returnedAt = Date.now();
    const watch = new AlmSeverePageWatch(AGENT_IDS);
    const toEvent = ([ms, agentId, step]: typeof steps[number]) => toPageEvent(agentId, `rallar.browser.rejoin.${step}`, { atEpochMs: returnedAt + ms });
    watch.recordEvents(steps.filter(([ms]) => ms < 0).map(toEvent));
    steps.filter(([ms]) => ms >= 0).forEach((step) => setTimeout(() => watch.recordEvents([toEvent(step)]), step[0]));
    const resumed: { readonly playerId: string; readonly ms: number; }[] = [];
    const resuming = resumeAlmSevereGivenUpPages({
        timers: createDefaultTimers(),
        readWatch: () => watch,
        resume: async (playerId) => {
            resumed.push({ playerId, ms: Date.now() - returnedAt });
        },
        untilEpochMs: returnedAt + RECOVERY_MS
    });
    await vi.runAllTimersAsync();
    await resuming;
    return resumed;
}

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

it('resumes at the return each page that had given up, once, and none that never did', async () => {
    const resumed = await resumeAfter([
        [-9000, 'agent-c', 'gave_up'],
        [-5000, 'agent-a', 'attempt_failed']
    ]);

    expect(resumed).toEqual([{ playerId: 'subscriber', ms: 0 }]);
});

it('resumes a page whose last attempt was under way at the return as soon as it gives up', async () => {
    const [resumed, ...more] = await resumeAfter([[-5000, 'agent-c', 'attempt_failed'], [20_000, 'agent-c', 'gave_up']]);

    expect(resumed.playerId).toBe('subscriber');
    expect(resumed.ms).toBeGreaterThanOrEqual(20_000);
    expect(resumed.ms).toBeLessThan(20_500);
    expect(more).toEqual([]);
});

it('leaves a page alone that gave up and connected again, before the return or in one reading after it', async () => {
    expect(
        await resumeAfter([
            [-9000, 'agent-a', 'gave_up'],
            [-3000, 'agent-a', 'connected'],
            [10_050, 'agent-b', 'gave_up'],
            [10_050, 'agent-b', 'connected']
        ])
    ).toEqual([]);
});

it('answers a second giving up, and none after the recovery phase', async () => {
    const resumed = await resumeAfter([
        [-9000, 'agent-c', 'gave_up'],
        [30_000, 'agent-c', 'gave_up'],
        [RECOVERY_MS + 1000, 'agent-a', 'gave_up']
    ]);

    expect(resumed.map(({ playerId }) => playerId)).toEqual(['subscriber', 'subscriber']);
});
