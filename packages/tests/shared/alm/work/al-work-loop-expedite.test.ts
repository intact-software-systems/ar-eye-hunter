import { expect, it } from 'vitest';

import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createExpediteHarness,
    MAX_RUNS,
    retainExpedited,
    startBatchHeldOn
} from './al-work-expedite-harness.ts';
import { newWorkEntry } from './al-work-test-entries.ts';

it('reads a re-stated row once and claims it once before the batch\'s next claim', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'in-flight');

    await retainExpedited(harness, ['parked']);
    await retainExpedited(harness, ['parked']);
    open();

    await expect.poll(() => harness.log).toContain('run:parked');
    await harness.workLoop.dispose();
    expect(harness.log).toEqual(['run:in-flight', 'read:parked', 'run:parked']);
});

it('reads at most a page of expedited rows before the batch\'s next claim, and runs them in the order they parked', async () => {
    const harness = createExpediteHarness(2);
    const open = await startBatchHeldOn(harness, 'in-flight');

    await retainExpedited(harness, ['a', 'b', 'c']);
    open();

    await expect.poll(() => harness.log).toHaveLength(7);
    await harness.workLoop.dispose();
    expect(harness.log).toEqual(['run:in-flight', 'read:a', 'read:b', 'run:a', 'read:c', 'run:b', 'run:c']);
});

it('reruns an expedited row in its own place, ahead of a row parked after it, and both ahead of the selection', async () => {
    const harness = createExpediteHarness(16);
    let firstRuns = 0;
    harness.answers.set('first', () => ({ status: (firstRuns += 1) === 1 ? 'retry' : 'completed' }));
    const openFirst = harness.hold('first');
    const openInFlight = harness.hold('a-in-flight');
    await harness.port.retainIfAbsent(newWorkEntry('AL_TEST', 'a-in-flight'));
    await harness.port.retainIfAbsent(newWorkEntry('AL_TEST', 'z-selected'));
    harness.workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
    await expect.poll(() => harness.log).toContain('run:a-in-flight');

    await retainExpedited(harness, ['first']);
    openInFlight();
    await expect.poll(() => harness.log).toContain('run:first');
    await retainExpedited(harness, ['second']);
    openFirst();

    await expect.poll(() => harness.log).toContain('run:z-selected');
    await harness.workLoop.dispose();
    expect(harness.log).toEqual([
        'run:a-in-flight',
        'read:first',
        'run:first',
        'read:second',
        'run:first',
        'run:second',
        'run:z-selected'
    ]);
});

it('counts each row that joined the batch after its selection as expedited, and the claims it selected as not', async () => {
    const harness = createExpediteHarness(2);
    const open = await startBatchHeldOn(harness, 'in-flight');

    await retainExpedited(harness, ['a', 'b', 'c']);
    open();

    await expect.poll(() => harness.batches.find((batch) => batch.claimedCount > 1)).toMatchObject({
        claimedCount: 4,
        completedCount: 4,
        expeditedCount: 3,
        end: 'drained'
    });
});

it('reads nothing for a row named while no batch runs: the batch its commit starts claims it as a due row', async () => {
    const harness = createExpediteHarness(16);

    await retainExpedited(harness, ['idle']);

    await expect.poll(() => harness.log).toContain('run:idle');
    await harness.workLoop.dispose();
    expect(harness.log).toEqual(['run:idle']);
});

it('runs a row the batch already holds once, though it was named while that claim ran', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'taken');

    harness.workLoop.expedite([newWorkEntry('AL_TEST', 'taken').key], MAX_RUNS);
    open();

    await expect.poll(() => harness.log).toContain('read:taken');
    await harness.workLoop.dispose();
    expect(harness.log).toEqual(['run:taken', 'read:taken']);
});

it('gives an expedited row that keeps answering retry its runs, then leaves its retry to the batch release', async () => {
    const harness = createExpediteHarness(16);
    harness.answers.set('parked', () => ({ status: 'retry' }));
    const open = await startBatchHeldOn(harness, 'in-flight');

    await retainExpedited(harness, ['parked']);
    open();

    await expect.poll(async () => (await harness.queue.getItem(newWorkEntry('AL_TEST', 'parked').key))?.status)
        .toBe(EntityStatus.RETRY);
    await harness.workLoop.dispose();
    expect(harness.log).toEqual(['run:in-flight', 'read:parked', 'run:parked', 'run:parked', 'run:parked']);
});

it('states each run of an expedited row to that run: the first run, then each re-run, and a batch claim as claimed', async () => {
    const harness = createExpediteHarness(16);
    harness.answers.set('parked', () => ({ status: 'retry' }));
    const open = await startBatchHeldOn(harness, 'in-flight');

    await retainExpedited(harness, ['parked']);
    open();

    await expect.poll(async () => (await harness.queue.getItem(newWorkEntry('AL_TEST', 'parked').key))?.status)
        .toBe(EntityStatus.RETRY);
    await harness.workLoop.dispose();
    expect(harness.claimRuns).toEqual(['in-flight:claimed:1', 'parked:expedited:1', 'parked:expedited:2', 'parked:expedited:3']);
});

it.each([
    { spent: 'one of its runs on a not-ready answer that fell due', answers: ['not-ready', 'retry', 'retry', 'retry'] },
    { spent: 'every run before its not-ready answer fell due', answers: ['retry', 'retry', 'not-ready', 'retry'] }
])('gives an expedited row its runs and no more when it spent $spent', async ({ answers }) => {
    const harness = createExpediteHarness(16);
    const left = [...answers];
    harness.answers.set('parked', () => left.shift() === 'retry' ? { status: 'retry' } : { status: 'not-ready', readyAtMs: 0 });
    const open = harness.hold('a-in-flight');
    const openBehind = harness.hold('z-behind');
    await harness.port.retainIfAbsent(newWorkEntry('AL_TEST', 'a-in-flight'));
    await harness.port.retainIfAbsent(newWorkEntry('AL_TEST', 'z-behind'));
    harness.workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
    await expect.poll(() => harness.log).toContain('run:a-in-flight');

    await retainExpedited(harness, ['parked']);
    open();

    await expect.poll(() => harness.log).toContain('run:z-behind');
    const claimRuns = [...harness.claimRuns];
    openBehind();
    await harness.workLoop.dispose();
    expect(claimRuns).toEqual([
        'a-in-flight:claimed:1',
        'parked:expedited:1',
        'parked:expedited:2',
        'parked:expedited:3',
        'z-behind:claimed:1'
    ]);
});

it('runs an expedited row ahead of a selected row whose not-ready answer fell due, which runs again behind it', async () => {
    const harness = createExpediteHarness(16);
    let inFlightRuns = 0;
    harness.answers.set(
        'a-in-flight',
        () => (inFlightRuns += 1) === 1 ? { status: 'not-ready', readyAtMs: 0 } : { status: 'completed' }
    );
    const open = harness.hold('a-in-flight');
    await harness.port.retainIfAbsent(newWorkEntry('AL_TEST', 'a-in-flight'));
    await harness.port.retainIfAbsent(newWorkEntry('AL_TEST', 'z-selected'));
    harness.workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
    await expect.poll(() => harness.log).toContain('run:a-in-flight');

    await retainExpedited(harness, ['parked']);
    open();

    await expect.poll(() => harness.log).toContain('run:z-selected');
    await harness.workLoop.dispose();
    expect(harness.log).toEqual(['run:a-in-flight', 'read:parked', 'run:parked', 'run:a-in-flight', 'run:z-selected']);
});

it('runs an expedited row no more once the work loop is disposed', async () => {
    const harness = createExpediteHarness(16);
    const disposals: Promise<void>[] = [];
    harness.answers.set('parked', () => {
        disposals.push(harness.workLoop.dispose());
        return { status: 'retry' };
    });
    const open = await startBatchHeldOn(harness, 'in-flight');

    await retainExpedited(harness, ['parked']);
    open();

    await expect.poll(() => disposals).toHaveLength(1);
    await Promise.all(disposals);
    expect(harness.log).toEqual(['run:in-flight', 'read:parked', 'run:parked']);
});

it('refuses an expedited row given no run', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'in-flight');

    expect(() => harness.workLoop.expedite([newWorkEntry('AL_TEST', 'parked').key], 0))
        .toThrow('An expedited row is given at least one run');
    open();
});
