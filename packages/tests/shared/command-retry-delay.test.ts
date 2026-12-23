import { Command, CommandCancelledError } from '@shared/cache/Command.ts';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

describe('Command retry delay', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('starts the retry when the wait is over and not sooner', async () => {
        const { outcome, attemptedAtMs } = startRefusedCommand();
        await vi.runAllTimersAsync();

        expect(await outcome).toMatchObject({ message: 'refused' });
        expect(attemptedAtMs.map((atMs) => atMs - attemptedAtMs[0])).toEqual([0, 1_000, 3_000]);
    });

    it('ends the wait at once when it is cancelled, and tries no more', async () => {
        const { command, outcome, attemptedAtMs } = startRefusedCommand();
        await vi.advanceTimersByTimeAsync(500);
        command.cancel();

        expect(await outcome).toBeInstanceOf(CommandCancelledError);
        expect(vi.getTimerCount()).toBe(0);
        expect(attemptedAtMs).toHaveLength(1);
    });

    it('ends the wait at once when its signal aborts, and tries no more', async () => {
        const abort = new AbortController();
        const { outcome, attemptedAtMs } = startRefusedCommand(abort.signal);
        await vi.advanceTimersByTimeAsync(500);
        abort.abort();

        expect(await outcome).toBeInstanceOf(CommandCancelledError);
        expect(vi.getTimerCount()).toBe(0);
        expect(attemptedAtMs).toHaveLength(1);
    });
});

function startRefusedCommand(signal?: AbortSignal) {
    const attemptedAtMs: number[] = [];
    const command = new Command<string>(async () => {
        attemptedAtMs.push(Date.now());
        throw new Error('refused');
    }, { maxAttempts: 3, retryDelayMs: (_, attempt) => attempt * 1_000, signal });
    return { command, attemptedAtMs, outcome: command.run().catch((error) => error) };
}
