import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

const START_MS = 10_000;
/** A readiness probe that reads browser storage took this long on a loaded page. */
const SLOW_PROBE_MS = 3_000;

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START_MS);
    onTestFinished(() => {
        vi.useRealTimers();
    });
});

describe('a task that the engine starts on time', () => {
    it('starts at its time beside a pass that waits for the slow answer of another task, and brings no pass forward', async () => {
        const { engine, probedAtMs } = createEngineWithSlowTask();
        const ranAtMs = includeTimedTask(engine);
        engine.start();
        await vi.advanceTimersByTimeAsync(10);
        expect(probedAtMs).toEqual([START_MS]);

        engine.wakeAt('timed', START_MS + 500);
        await vi.advanceTimersByTimeAsync(1_490);

        expect(ranAtMs).toEqual([START_MS + 500]);
        expect(probedAtMs).toEqual([START_MS]);
    });

    it('takes the time set last, and runs once for it', async () => {
        const { engine } = createEngineWithSlowTask();
        const ranAtMs = includeTimedTask(engine);
        engine.wakeAt('timed', START_MS + 100);
        engine.start();
        engine.wakeAt('timed', START_MS + 700);
        await vi.advanceTimersByTimeAsync(5_000);
        engine.wakeAt('timed', START_MS + 9_500);
        engine.wakeAt('timed', undefined);
        await vi.advanceTimersByTimeAsync(5_000);

        expect(ranAtMs).toEqual([START_MS + 700]);
    });

    it('never runs twice at once: a time that comes while it runs starts it when it is done', async () => {
        const { engine } = createEngineWithSlowTask();
        const ranAtMs = includeTimedTask(engine, async () => await sleep(1_000));
        engine.start();
        engine.wakeAt('timed', START_MS + 100);
        await vi.advanceTimersByTimeAsync(150);
        engine.wakeAt('timed', START_MS + 200);
        await vi.advanceTimersByTimeAsync(5_000);

        expect(ranAtMs).toHaveLength(2);
        expect(ranAtMs[1]).toBeGreaterThanOrEqual(START_MS + 1_100);
        expect(ranAtMs[1]).toBeLessThan(START_MS + 1_110);
    });

    it('starts no more once the engine stops, which waits for the run under way, and again when the engine starts again', async () => {
        const { engine } = createEngineWithSlowTask();
        const ranAtMs = includeTimedTask(engine, async () => await sleep(1_000));
        engine.start();
        engine.wakeAt('timed', START_MS + 100);
        await vi.advanceTimersByTimeAsync(150);
        engine.wakeAt('timed', START_MS + 1_500);
        let stoppedAtMs = 0;
        void engine.stop().then(() => stoppedAtMs = Date.now());
        await vi.advanceTimersByTimeAsync(5_000);

        expect(stoppedAtMs).toBeGreaterThanOrEqual(START_MS + 1_100);
        expect(ranAtMs).toEqual([START_MS + 100]);

        engine.start();
        await vi.advanceTimersByTimeAsync(0);
        expect(ranAtMs).toEqual([START_MS + 100, START_MS + 5_150]);
    });

    it('reports a failed run once and runs again at its next time', async () => {
        const failures: string[] = [];
        const { engine } = createEngineWithSlowTask((taskId, error) => void failures.push(`${taskId}: ${error.message}`));
        const ranAtMs = includeTimedTask(engine, () => ranAtMs.length === 1 ? Promise.reject(new Error('no luck')) : Promise.resolve());
        engine.start();
        engine.wakeAt('timed', START_MS + 100);
        await vi.advanceTimersByTimeAsync(200);
        engine.wakeAt('timed', START_MS + 300);
        await vi.advanceTimersByTimeAsync(200);

        expect(failures).toEqual(['timed: no luck']);
        expect(ranAtMs).toEqual([START_MS + 100, START_MS + 300]);
    });

    it('runs at its time when the clock leaps ahead of the timer, within the engine\'s longest wait', async () => {
        const { engine } = createEngineWithSlowTask();
        const ranAtMs = includeTimedTask(engine);
        engine.start();
        engine.wakeAt('timed', START_MS + 3_600_000);
        await vi.advanceTimersByTimeAsync(1_000);
        vi.setSystemTime(START_MS + 3_600_000);
        await vi.advanceTimersByTimeAsync(2_000);

        expect(ranAtMs).toEqual([START_MS + 3_602_000]);
    });

    it('takes whole milliseconds only, and no time for a task it does not hold', () => {
        const { engine } = createEngineWithSlowTask();
        includeTimedTask(engine);

        expect(() => engine.wakeAt('timed', START_MS + 0.5)).toThrow(RangeError);
        expect(engine.excludeTask('timed')).toBe(true);
        expect(() => engine.wakeAt('timed', START_MS + 0.5)).not.toThrow();
    });
});

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** An engine whose one other task has no work, and takes long to say so. */
function createEngineWithSlowTask(reportTaskFailure: InboxOutboxEngine.Dependencies['reportTaskFailure'] = () => undefined) {
    const engine = new InboxOutboxEngine({ nowEpochMs: () => Date.now(), random: () => 0.5, reportTaskFailure });
    const probedAtMs: number[] = [];
    engine.includeTask('slow', {
        name: 'slow',
        maxConcurrency: () => 1,
        isWork: async () => {
            probedAtMs.push(Date.now());
            await sleep(SLOW_PROBE_MS);
            return false;
        },
        runnable: () => Promise.resolve(),
        ongoingTasks: []
    });
    onTestFinished(async () => {
        const stopping = engine.stop().catch(() => undefined);
        await vi.advanceTimersByTimeAsync(2 * SLOW_PROBE_MS);
        await stopping;
    });
    return { engine, probedAtMs };
}

function includeTimedTask(engine: InboxOutboxEngine, run: () => Promise<void> = () => Promise.resolve()): number[] {
    const ranAtMs: number[] = [];
    engine.includeOnTimeTask('timed', async () => {
        ranAtMs.push(Date.now());
        await run();
    });
    return ranAtMs;
}
