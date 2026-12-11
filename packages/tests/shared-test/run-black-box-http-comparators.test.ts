import { describe, expect, it } from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { runBlackBox } from '../../shared-test/black-box-runner/run-black-box.ts';

function generationStep(input: { readonly comparators: readonly ApiJsonObject[]; readonly poll?: ApiJsonObject; }) {
    return {
        HTTP: {
            request: {
                ...(input.poll === undefined ? {} : { action: 'poll-until', poll: input.poll }),
                method: 'GET',
                path: 'http://comparators.test/formation',
                scenarioExecutionNumber: 1,
                interactionExecutionNumber: 1
            },
            response: { status: 200, body: { pending: { reconfigureQueued: true } }, comparators: input.comparators }
        },
        readGeneration: {}
    };
}

/** Answers each read with the next generation; the log names the generation each read was answered with. */
function createGenerationFetch(generations: readonly number[]) {
    const reads: number[] = [];
    const fetch = async () => {
        const generation = generations[Math.min(reads.length, generations.length - 1)];
        reads.push(generation);
        return Response.json({ pending: { reconfigureQueued: true, generation } });
    };
    return { fetch, reads };
}

describe('runBlackBox HTTP expect.comparators', () => {
    it('fails a response whose body matches but whose comparator does not hold', async () => {
        const http = createGenerationFetch([2]);
        const report = await runBlackBox(
            [generationStep({ comparators: [{ path: 'pending.generation', gt: 2 }] })],
            0,
            { failFast: true, dependencies: { now: Date.now, createUuid: () => 'comparators', fetch: http.fetch } }
        );

        expect(report.resultsByName.readGeneration[0]).toMatchObject({
            status: 'FAILURE',
            details: { failures: [{ path: 'pending.generation', comparator: 'gt', expected: 2, actual: 2 }] }
        });
    });

    it('polls until the comparator holds', async () => {
        const http = createGenerationFetch([2, 2, 3]);
        const report = await runBlackBox(
            [generationStep({
                comparators: [{ path: 'pending.generation', gt: 2 }],
                poll: { maxAttempts: 5, backoffMs: 1, backoffMultiplier: 1 }
            })],
            0,
            { failFast: true, dependencies: { now: Date.now, createUuid: () => 'comparators', fetch: http.fetch } }
        );

        expect(report.summary.failure).toBe(0);
        expect(http.reads).toEqual([2, 2, 3]);
    });
});
