import { expect, it, onTestFinished, vi } from 'vitest';

import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { AL_WORK_TURN_MAX_WAIT_MS } from '@shared/alm/work/al-work-turn-queue.ts';

import {
    createExpediteHarness,
    retainExpedited,
    startBatchHeldOn,
    type ExpediteHarness
} from './al-work-expedite-harness.ts';
import { newWorkEntry } from './al-work-test-entries.ts';

/** Hands the batch a turn that logs `turn:<id>` when it runs and answers its id. */
function offerTurn(harness: ExpediteHarness, id: string): Promise<string> {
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

it('runs a task at once while no batch runs', async () => {
    const harness = createExpediteHarness(16);

    const answer = offerTurn(harness, 'idle');

    expect(harness.log).toEqual(['turn:idle']);
    await expect(answer).resolves.toBe('idle');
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

it('runs a task at once past a page of waiting turns, beside the claim in flight', async () => {
    const harness = createExpediteHarness(2);
    const open = await startBatchHeldOn(harness, 'in-flight');

    const taken = [offerTurn(harness, 'a'), offerTurn(harness, 'b')];
    const pastTheBound = offerTurn(harness, 'past-the-bound');
    expect(harness.log).toEqual(['run:in-flight', 'turn:past-the-bound']);
    open();

    await Promise.all([...taken, pastTheBound]);
    expect(harness.log).toEqual(['run:in-flight', 'turn:past-the-bound', 'turn:a', 'turn:b']);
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

/** Logs `select` for each selection the batches after this call make. */
function logSelections(harness: ExpediteHarness): void {
    const claim = harness.port.claim.bind(harness.port);
    vi.spyOn(harness.port, 'claim').mockImplementation(async (input) => {
        harness.log.push('select');
        return await claim(input);
    });
}

it('runs a turn handed during the batch\'s last turns at once when no commit is owed, and starts no batch for it', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'in-flight');
    logSelections(harness);
    let handedDuringTurn: Promise<string> | undefined;

    const answer = harness.handler.runInTurn(async () => {
        handedDuringTurn = offerTurn(harness, 'during-turn');
    });
    open();

    await answer;
    await expect(handedDuringTurn).resolves.toBe('during-turn');
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    expect(harness.log).toEqual(['run:in-flight', 'turn:during-turn']);
    expect(harness.batches).toHaveLength(1);
});

it('leaves a turn handed during the batch\'s last turns to the batch a commit owes, which runs it after its selection', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'in-flight');
    logSelections(harness);
    let handedDuringTurn: Promise<string> | undefined;

    const answer = harness.handler.runInTurn(async () => {
        harness.handler.committed(AL_WORK_UNDESCRIBED_COMMIT);
        handedDuringTurn = offerTurn(harness, 'during-turn');
    });
    open();

    await answer;
    await expect(handedDuringTurn).resolves.toBe('during-turn');
    expect(harness.log).toEqual(['run:in-flight', 'select', 'turn:during-turn']);
});

/** Fake timers that still follow real time, so a poll settles, while a test moves the bound's timer by hand. */
function useBoundTimers(): void {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    onTestFinished(() => {
        vi.useRealTimers();
    });
}

it('runs the turns waiting behind a claim in flight past the bound at once, beside that claim, each once', async () => {
    useBoundTimers();
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'in-flight');
    const answers = [offerTurn(harness, 'a'), offerTurn(harness, 'b')];

    await vi.advanceTimersByTimeAsync(AL_WORK_TURN_MAX_WAIT_MS - 200);
    expect(harness.log).toEqual(['run:in-flight']);
    await vi.advanceTimersByTimeAsync(200);

    await expect(Promise.all(answers)).resolves.toEqual(['a', 'b']);
    expect(harness.log).toEqual(['run:in-flight', 'turn:a', 'turn:b']);
    open();
    await expect.poll(() => harness.batches).toHaveLength(1);
    expect(harness.log).toEqual(['run:in-flight', 'turn:a', 'turn:b']);
});

it('never runs a turn at once for waiting behind slower turns', async () => {
    useBoundTimers();
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'in-flight');
    const slowTurn = Promise.withResolvers<void>();
    const slow = harness.handler.runInTurn(async () => {
        harness.log.push('turn:slow');
        await slowTurn.promise;
    });
    const behind = offerTurn(harness, 'behind-slow');
    open();
    await expect.poll(() => harness.log).toContain('turn:slow');

    await vi.advanceTimersByTimeAsync(3 * AL_WORK_TURN_MAX_WAIT_MS);
    expect(harness.log).toEqual(['run:in-flight', 'turn:slow']);
    slowTurn.resolve();

    await Promise.all([slow, behind]);
    expect(harness.log).toEqual(['run:in-flight', 'turn:slow', 'turn:behind-slow']);
});

it('runs the turns waiting when its batch fails at once, and starts no batch for them', async () => {
    const harness = createExpediteHarness(16);
    const claim = harness.port.claim.bind(harness.port);
    const selecting = Promise.withResolvers<void>();
    const failSelection = Promise.withResolvers<void>();
    let selections = 0;
    vi.spyOn(harness.port, 'claim').mockImplementation(async (input) => {
        selections += 1;
        if (selections > 1) {
            return await claim(input);
        }
        selecting.resolve();
        await failSelection.promise;
        throw new Error('selection failed');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    harness.handler.committed(AL_WORK_UNDESCRIBED_COMMIT);
    await selecting.promise;

    const answer = offerTurn(harness, 'a');
    failSelection.resolve();

    await expect(answer).resolves.toBe('a');
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    expect(selections).toBe(1);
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

it('runs the waiting turns at once when the handler is disposed, and every task handed after it at once', async () => {
    const harness = createExpediteHarness(16);
    const open = await startBatchHeldOn(harness, 'in-flight');
    const answer = offerTurn(harness, 'a');

    const disposed = harness.handler.dispose();

    await expect(answer).resolves.toBe('a');
    expect(harness.log).toEqual(['run:in-flight', 'turn:a']);
    await expect(offerTurn(harness, 'after-disposal')).resolves.toBe('after-disposal');
    expect(harness.log).toEqual(['run:in-flight', 'turn:a', 'turn:after-disposal']);
    open();
    await disposed;
});
