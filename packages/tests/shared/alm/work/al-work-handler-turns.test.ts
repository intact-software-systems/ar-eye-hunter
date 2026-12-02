import { expect, it } from 'vitest';

import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';

import {
    createExpediteHarness,
    retainExpedited,
    startBatchHeldOn,
    type ExpediteHarness
} from './al-work-expedite-harness.ts';
import { newWorkEntry } from './al-work-test-entries.ts';

/** Hands the batch a turn that logs `turn:<id>` when it runs and answers its id; undefined when the handler refused it. */
function offerTurn(harness: ExpediteHarness, id: string): Promise<string> | undefined {
    return harness.handler.runInTurn(async () => {
        harness.log.push(`turn:${id}`);
        return id;
    });
}

/** Starts a batch over `a-in-flight`, held in its claim, and `z-selected` behind it. */
async function startBatchWithSelectionHeld(harness: ExpediteHarness): Promise<() => void> {
    const open = harness.hold('a-in-flight');
    await harness.port.retainIfAbsent(newWorkEntry('AL_TEST', 'a-in-flight'));
    await harness.port.retainIfAbsent(newWorkEntry('AL_TEST', 'z-selected'));
    harness.handler.committed(AL_WORK_UNDESCRIBED_COMMIT);
    await expect.poll(() => harness.log).toContain('run:a-in-flight');
    return open;
}

it('answers that no batch runs, so the caller runs the task itself', () => {
    const harness = createExpediteHarness(16);

    expect(offerTurn(harness, 'idle')).toBeUndefined();
    expect(harness.log).toEqual([]);
});

it('runs a turn handed to a running batch after the claim in flight and before its next claim', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchWithSelectionHeld(harness);

    const answer = offerTurn(harness, 'a');
    await Promise.resolve();
    expect(harness.log).toEqual(['run:a-in-flight']);
    open();

    await expect(answer).resolves.toBe('a');
    await expect.poll(() => harness.log).toContain('run:z-selected');
    expect(harness.log).toEqual(['run:a-in-flight', 'turn:a', 'run:z-selected']);
});

it('runs the turns oldest first', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchWithSelectionHeld(harness);

    const answers = ['a', 'b', 'c'].map((id) => offerTurn(harness, id));
    open();

    await Promise.all(answers);
    await expect.poll(() => harness.log).toContain('run:z-selected');
    expect(harness.log).toEqual(['run:a-in-flight', 'turn:a', 'turn:b', 'turn:c', 'run:z-selected']);
});

it('runs a turn after the expedited claims the batch took, though the turn was handed first', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchWithSelectionHeld(harness);

    const answer = offerTurn(harness, 'a');
    await retainExpedited(harness, ['parked']);
    open();

    await answer;
    await expect.poll(() => harness.log).toContain('run:z-selected');
    expect(harness.log).toEqual(['run:a-in-flight', 'read:parked', 'run:parked', 'turn:a', 'run:z-selected']);
});

it('claims a row a turn named before the batch\'s next selected claim', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchWithSelectionHeld(harness);

    const answer = harness.handler.runInTurn(async () => {
        harness.log.push('turn:parks');
        await retainExpedited(harness, ['parked-by-turn']);
    });
    open();

    await answer;
    await expect.poll(() => harness.log).toContain('run:z-selected');
    expect(harness.log).toEqual([
        'run:a-in-flight',
        'turn:parks',
        'read:parked-by-turn',
        'run:parked-by-turn',
        'run:z-selected'
    ]);
});

it('refuses a turn past a page of waiting turns, so that caller runs its task itself', async () => {
    const harness = createExpediteHarness(2);
    const open = await startBatchHeldOn(harness, 'in-flight');

    const taken = [offerTurn(harness, 'a'), offerTurn(harness, 'b')];
    const refused = offerTurn(harness, 'past-the-bound');
    open();

    expect(taken.every((answer) => answer !== undefined)).toBe(true);
    expect(refused).toBeUndefined();
    await Promise.all(taken);
    expect(harness.log).toEqual(['run:in-flight', 'turn:a', 'turn:b']);
});

it('runs the turns waiting when its claims are done before the batch ends', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'in-flight');
    const batchesEndedBeforeTurn: number[] = [];

    const answer = harness.handler.runInTurn(async () => {
        batchesEndedBeforeTurn.push(harness.batches.length);
    });
    open();

    await answer;
    await expect.poll(() => harness.batches).toHaveLength(1);
    expect(batchesEndedBeforeTurn).toEqual([0]);
});

it('hands a turn handed during the batch\'s last turns to the batch that follows, which it starts', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'in-flight');
    const batchesEndedBeforeTurn: number[] = [];
    let handedDuringTurn: Promise<void> | undefined;

    const answer = harness.handler.runInTurn(async () => {
        handedDuringTurn = harness.handler.runInTurn(async () => {
            batchesEndedBeforeTurn.push(harness.batches.length);
        });
    });
    open();

    await answer;
    expect(handedDuringTurn).toBeDefined();
    await handedDuringTurn;
    expect(batchesEndedBeforeTurn).toEqual([1]);
    await expect.poll(() => harness.batches).toHaveLength(2);
});

it('gives a turn\'s failure to its caller and runs the batch\'s next claim', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchWithSelectionHeld(harness);

    const failed = harness.handler.runInTurn(async () => {
        throw new Error('admission failed');
    });
    open();

    await expect(failed).rejects.toThrow('admission failed');
    await expect.poll(() => harness.log).toContain('run:z-selected');
});

it('runs the waiting turns at once when the handler is disposed, and refuses every turn after', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'in-flight');
    const answer = offerTurn(harness, 'a');

    const disposed = harness.handler.dispose();

    await expect(answer).resolves.toBe('a');
    expect(harness.log).toEqual(['run:in-flight', 'turn:a']);
    expect(offerTurn(harness, 'after-disposal')).toBeUndefined();
    open();
    await disposed;
});
