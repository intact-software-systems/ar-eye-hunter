import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    computeRallarBlackBoxClockReading,
    RALLAR_BLACK_BOX_CLOCK_OFFSET_MAX_UNCERTAINTY_MS
} from '@shared-test/rallar-bb-test/clock/compute-rallar-black-box-clock-offset.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import type { RallarBlackBoxTestResult } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import {
    API_BASE_URL,
    API_STARTED_AT_EPOCH_MS,
    CLOCK_PEER_ID,
    createSkewedAgent,
    toSteadyConfigAnswer,
    toSteadyTimeAnswer,
    type SkewedAgentInput
} from './skewed-agent-clock.ts';

const MEASURE = { kind: 'clock.offset', commandId: 'agent-clock', timeoutMs: 15_000 } as const;

async function measure(input: Partial<SkewedAgentInput>) {
    const agent = createSkewedAgent({
        skewMs: 0,
        toTimeAnswer: toSteadyTimeAnswer(10, 10),
        toConfigAnswer: toSteadyConfigAnswer,
        ...input
    });
    await agent.configure();
    const result = await agent.runtime.run(MEASURE);
    return { result, configRequestCount: agent.configRequestCount(), timeRequestedAtMs: agent.timeRequestedAtMs() };
}

/** The distance from the offset the command recorded to the true one, and the uncertainty it recorded. */
function toOffsetError(result: RallarBlackBoxTestResult, trueOffsetMs: number) {
    const value = isJsonRecordValue(result.value) ? result.value : {};
    return { errorMs: Math.abs(Number(value.offsetMs) - trueOffsetMs), uncertaintyMs: Number(value.uncertaintyMs) };
}

describe('a clock reading from one answered GET /api/time', () => {
    const observation = {
        remoteEpochMs: API_STARTED_AT_EPOCH_MS,
        requestStartedAtMonotonicMs: 100,
        responseReceivedAtMonotonicMs: 120
    };

    it('bounds the offset by the whole round trip: API less agent, from -1 - 1 to 20 + 3 around a zero true offset', () => {
        // The remote window is [T - 1, T + 20 + 2 + 1]; the agent's whole millisecond widens the low side by 1.
        expect(computeRallarBlackBoxClockReading(observation, API_STARTED_AT_EPOCH_MS).right).toEqual({
            offsetMs: 11,
            uncertaintyMs: 13,
            measuredAtEpochMs: API_STARTED_AT_EPOCH_MS
        });
    });

    it('states no uncertainty above the exported bound at the slowest answer it takes, and refuses a slower one', () => {
        const toReading = (roundTripMs: number) =>
            computeRallarBlackBoxClockReading(
                { ...observation, responseReceivedAtMonotonicMs: 100 + roundTripMs },
                API_STARTED_AT_EPOCH_MS
            );

        expect(toReading(498).right?.uncertaintyMs).toBe(RALLAR_BLACK_BOX_CLOCK_OFFSET_MAX_UNCERTAINTY_MS);
        expect(RALLAR_BLACK_BOX_CLOCK_OFFSET_MAX_UNCERTAINTY_MS).toBe(252);
        expect(toReading(499).left).toEqual(['Remote clock request exceeds the allowed round-trip time.']);
    });
});

describe('the clock.offset command', () => {
    it.each([
        ['5 s ahead of the API', 5_000],
        ['5 s behind the API', -5_000],
        ['level with the API', 0]
    ])('records the offset of an agent %s within the uncertainty it states', async (_label, skewMs) => {
        const { result, configRequestCount, timeRequestedAtMs } = await measure({ skewMs });

        expect(result.ok, result.error?.message).toBe(true);
        expect(result.value).toEqual({
            reference: 'api-time',
            offsetMs: expect.any(Number),
            uncertaintyMs: 13,
            measuredAtEpochMs: expect.any(Number)
        });
        const { errorMs, uncertaintyMs } = toOffsetError(result, -skewMs);
        expect(errorMs).toBeLessThanOrEqual(uncertaintyMs);
        expect(configRequestCount).toBe(1);
        expect(timeRequestedAtMs).toHaveLength(8);
        // Eight requests at once would queue on each other, and one busy moment of the page would hold them all.
        const pausesMs = timeRequestedAtMs.slice(1).map((atMs, index) => atMs - timeRequestedAtMs[index] - 20);
        expect(Math.min(...pausesMs)).toBeGreaterThanOrEqual(100);
    });

    it.each([
        ['outward', 90, 2],
        ['on the way back', 2, 90]
    ])('still holds the true offset when nearly the whole round trip is spent %s', async (_label, outwardMs, returnMs) => {
        const { result } = await measure({ skewMs: 5_000, toTimeAnswer: toSteadyTimeAnswer(outwardMs, returnMs) });

        const { errorMs, uncertaintyMs } = toOffsetError(result, -5_000);
        expect(errorMs).toBeLessThanOrEqual(uncertaintyMs);
    });

    it.each([
        ['5 s ahead', 5_000],
        ['5 s behind', -5_000]
    ])('still holds the true offset of an agent %s whose page stalls 40 ms before every reading of a clock', async (_label, skewMs) => {
        // The answer's time is written as it leaves, so any part of a stall read outside the round trip shows.
        const { result } = await measure({ skewMs, clockReadMs: 40, toTimeAnswer: toSteadyTimeAnswer(0, 0) });

        const { errorMs, uncertaintyMs } = toOffsetError(result, -skewMs);
        expect(errorMs).toBeLessThanOrEqual(uncertaintyMs);
    });

    it('adopts the answer of the shortest round trip among those it can use', async () => {
        const { result } = await measure({
            toTimeAnswer: (index) =>
                index === 0
                    ? { outwardMs: 400, returnMs: 400 }
                    : index === 1
                    ? { outwardMs: 5, returnMs: 5, status: 503 }
                    : { outwardMs: index === 4 ? 3 : 30, returnMs: index === 4 ? 3 : 30 }
        });

        expect(result.value).toMatchObject({ uncertaintyMs: 6 });
    });

    it.each(
        [
            ['every answer is slower than the policy takes', { toTimeAnswer: toSteadyTimeAnswer(400, 400) }],
            ['every answer is an error', { toTimeAnswer: () => ({ outwardMs: 5, returnMs: 5, status: 500 }) }],
            [
                'every answer names another clock than the API\'s config',
                { toTimeAnswer: () => ({ outwardMs: 5, returnMs: 5, serverPeerId: 'another-clock' }) }
            ],
            ['the API\'s config names no clock', { toConfigAnswer: () => ({ body: '{}' }) }],
            ['the API\'s config is no JSON', { toConfigAnswer: () => ({ body: '<html>' }) }],
            ['the API\'s config never crosses the network', { toConfigAnswer: () => 'network-failure' }],
            ['every config answer is an error', { toConfigAnswer: () => ({ ...toSteadyConfigAnswer(), status: 503 }) }]
        ] satisfies readonly (readonly [string, Partial<SkewedAgentInput>])[]
    )('fails and records no offset when %s', async (_label, input) => {
        const { result } = await measure(input);

        expect(result.ok).toBe(false);
        expect(result.error?.code).toBe('RALLAR_BLACK_BOX_CLOCK_OFFSET_NOT_MEASURED');
        expect(result.error?.message).toContain('/api/');
        expect(result.value).toBeUndefined();
    });

    it('measures past a config read that failed twice', async () => {
        const { result, timeRequestedAtMs } = await measure({
            skewMs: 5_000,
            toConfigAnswer: (index) => index === 0 ? 'network-failure' : { ...toSteadyConfigAnswer(), status: index === 1 ? 503 : 200 }
        });

        expect(result.ok, result.error?.message).toBe(true);
        const { errorMs, uncertaintyMs } = toOffsetError(result, -5_000);
        expect(errorMs).toBeLessThanOrEqual(uncertaintyMs);
        // The two reads came out of the one budget of eight attempts.
        expect(timeRequestedAtMs).toHaveLength(6);
    });

    it('names itself, not another command, where the page has no fetch', async () => {
        vi.stubGlobal('fetch', undefined);
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ readSession: () => undefined });
        vi.unstubAllGlobals();
        await runtime.run({ kind: 'configure', config: { runId: 'clock', agentId: 'agent', apiBaseUrl: API_BASE_URL } });

        const result = await runtime.run(MEASURE);

        expect(result.error?.message).toBe('fetch is not available for clock.offset.');
    });

    it('takes no field of its own at the control boundary', () => {
        expect(validateRallarBlackBoxTestCommand(MEASURE)).toEqual({ ok: true });
        expect(validateRallarBlackBoxTestCommand({ ...MEASURE, samples: 3 }).ok).toBe(false);
    });
});

/** The API's config or its time, or a request that only its own abort ends. */
type LiveAnswer = 'answers' | 'silent';

function createLiveRuntime(answers: Readonly<{ config: LiveAnswer; time: LiveAnswer; }>) {
    return createDefaultRallarBlackBoxBrowserTestRuntime({
        readSession: () => undefined,
        fetch: async (url, init) => {
            const isConfig = String(url).endsWith('/api/config');
            if (answers[isConfig ? 'config' : 'time'] === 'silent') {
                return await new Promise((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
                });
            }
            const time = { serverPeerId: CLOCK_PEER_ID, serverNowEpochMs: Date.now(), build: null };
            return new Response(isConfig ? toSteadyConfigAnswer().body : JSON.stringify(time));
        }
    });
}

describe('the time and the timers a clock.offset takes', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: API_STARTED_AT_EPOCH_MS });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    async function startMeasure(answers: Parameters<typeof createLiveRuntime>[0], timeoutMs: number | undefined) {
        const runtime = createLiveRuntime(answers);
        await runtime.run({ kind: 'configure', config: { runId: 'clock', agentId: 'agent', apiBaseUrl: API_BASE_URL } });
        const results: RallarBlackBoxTestResult[] = [];
        void runtime.run({ kind: 'clock.offset', commandId: 'agent-clock', timeoutMs }).then((result) => results.push(result));
        return results;
    }

    it.each(
        [
            ['time', { config: 'answers', time: 'silent' }],
            ['config', { config: 'silent', time: 'answers' }]
        ] as const
    )('gives up on a /api/%s that never answers with no timeout of its own, and leaves no timer', async (_route, answers) => {
        const results = await startMeasure(answers, undefined);

        // Eight attempts of 1 s and the seven pauses between them.
        await vi.advanceTimersByTimeAsync(8_700);

        expect(results.map(({ error }) => error?.code)).toEqual(['RALLAR_BLACK_BOX_CLOCK_OFFSET_NOT_MEASURED']);
        expect(vi.getTimerCount()).toBe(0);
    });

    it.each(
        [
            ['in an attempt after the first', 1_500, { config: 'answers', time: 'silent' }],
            ['in the config read', 500, { config: 'silent', time: 'answers' }],
            ['in the last attempt', 8_000, { config: 'answers', time: 'silent' }]
        ] as const
    )('ends at its command timeout %s, as a timeout', async (_label, timeoutMs, answers) => {
        const results = await startMeasure(answers, timeoutMs);

        await vi.advanceTimersByTimeAsync(timeoutMs - 1);
        expect(results).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);

        expect(results.map(({ error }) => error?.message)).toEqual(['Rallar black-box command timeout reached.']);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('leaves no timer once it measured', async () => {
        const results = await startMeasure({ config: 'answers', time: 'answers' }, 15_000);

        await vi.advanceTimersByTimeAsync(700);

        expect(results.map(({ ok }) => ok)).toEqual([true]);
        expect(vi.getTimerCount()).toBe(0);
    });
});
